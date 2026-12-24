// "Verwandte Seiten": pages and records that belong with the one that is
// open, and "Ähnliche Einträge gibt es schon" when creating a page or a
// record.
//
// Related pages come from two sources:
//   - the semantic index (modules/ai/semantic.ts) when an administrator switched
//     on meaning search and "ask" resolves to the instance provider for the
//     person: the mean of the page's stored vectors against the workspace.
//     No provider is called, nothing leaves the server; the open page must
//     be readable for the AI and every hit passes aiFilter (personal AI
//     rules, "Für KI gesperrt", PIN journals, …).
//   - without it (or to fill up): links from the page, backlinks, pages
//     that link to the same targets, records sharing tags (multi-select
//     values) and similar titles (modules/documents/title-words.ts: shared words, by how
//     rare they are in the workspace; nothing below a minimum).
// Everything passes the person's permissions: page roles, hidden records,
// the trash and locked journals.
//
// Duplicate detection is a cheap title comparison: candidates from the
// full-text index (title column), scored by character bigram similarity.
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { all, one, sql as statement } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { pageRole, requireMember, requirePage } from "@/modules/workspaces/permissions";
import { hiddenRowIds } from "@/modules/record-access/row-access";
import { hiddenFieldsFor } from "@/modules/record-access/field-access";
import { journalLocked } from "@/modules/page-locks/page-locks";
import { requireRow } from "@/modules/record-access/require-row";
import { refreshSearchIndex } from "@/modules/platform/search-port";
import { isShortTerm } from "@/modules/shared/chunks";
import { titleMatch, titleWords, wordWeight } from "./title-words";
import { entryOrder, textMatch } from "@/modules/platform/search-store";
import { ENCRYPTED_TITLE } from "@/modules/auth/e2ee";
import { aiFilter, aiMayRead } from "@/modules/ai/access";
import { semanticNeighbours } from "@/modules/ai/semantic";
import { allow } from "@/modules/platform/action-limits";
import { recordTitle } from "@/modules/ai/sources";
import type { Field, Identity, Page } from "@/modules/shared/types";
import { filterAsync, mapAsync } from "@/modules/shared/each-async";
import { recordSubPageIds } from "@/modules/databases/record-pages";
import type { JsonValue } from "@/modules/shared/json-value";

export type RelatedReason = "meaning" | "link" | "backlink" | "shared-links" | "tags" | "title";
export type RelatedItem = {
  pageId: string;
  rowId?: string;
  title: string;
  // Records: their database.
  pageTitle?: string;
  icon: string;
  kind: string;
  reasons: RelatedReason[];
  score: number;
};

export const RELATED_LIMIT = 8;
// A link to a page or record in stored HTML (as in modules/documents/page-graph.ts).
const reference = /(?:#page=|data-linked-source="|data-whiteboard=")([0-9a-f-]{36})(?:&(?:amp;)?row=([0-9a-f-]{36}))?/gi;
const key = (pageId: string, rowId?: string | null) => `${pageId}/${rowId || ""}`;

// Who may see what: one cache per request.
function visibility(user: Identity) {
  const pages = new Map<string, Page | null>();
  const hidden = new Map<string, Set<string>>();
  const page = async (id: string) => {
    if (!pages.has(id)) {
      // Raw: a whole page, it goes to pageRole.
      const p = await one<Page>("SELECT * FROM pages WHERE id=?", id) || null;
      pages.set(id, p && !p.deleted_at && !p.archived_at && !p.synced && await pageRole(user, p) && !(await journalLocked(user, p)) ? p : null);
    }
    return pages.get(id) || null;
  };
  return {
    page,
    async visible(pageId: string, rowId?: string | null) {
      const p = await page(pageId);
      if (!p) return false;
      if (!rowId) return true;
      if (
        p.kind !== "database" ||
        !(await orm.select({ x: sql`1` }).from(rowsTable).where(and(eq(rowsTable.id, rowId), eq(rowsTable.page_id, pageId))).limit(1)).length
      )
        return false;
      if (!hidden.has(pageId)) hidden.set(pageId, await hiddenRowIds(user, p));
      return !hidden.get(pageId)!.has(rowId);
    },
  };
}

async function fieldsOf(pageId: string): Promise<Field[]> {
  try {
    return JSON.parse((await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1))[0]?.fields || "[]");
  } catch {
    return [];
  }
}
async function cellsOf(rowId: string): Promise<Record<string, JsonValue | undefined>> {
  try {
    return JSON.parse((await orm.select({ cells: rowsTable.cells }).from(rowsTable).where(eq(rowsTable.id, rowId)).limit(1))[0]?.cells || "{}");
  } catch {
    return {};
  }
}
const indexReady = async () => {
  await refreshSearchIndex();
};

// The text of a page or record as stored HTML (for its links).
async function storedHtml(pageId: string, rowId: string | null) {
  if (!rowId) return (await orm.select({ html: documentsTable.html }).from(documentsTable).where(eq(documentsTable.page_id, pageId)).limit(1))[0]?.html || "";
  const [row] = await orm
    .select({ html: rowDocumentsTable.html, content: rowsTable.content })
    .from(rowsTable)
    .leftJoin(rowDocumentsTable, eq(rowDocumentsTable.row_id, rowsTable.id))
    .where(eq(rowsTable.id, rowId))
    .limit(1);
  return row?.html ?? row?.content ?? "";
}
// Documents and record texts of the workspace that contain a link.
async function linkingTo(workspaceId: string, needle: string, limit = 40) {
  const like = `%${needle.replace(/[%_\\]/g, "\\$&")}%`;
  const p = pagesTable;
  return [
    ...(await orm
      .select({ page_id: documentsTable.page_id, row_id: sql<string>`''` })
      .from(documentsTable)
      .innerJoin(p, eq(p.id, documentsTable.page_id))
      .where(and(eq(p.workspace_id, workspaceId), isNull(p.deleted_at), sql`${documentsTable.html} like ${like} escape '\\'`))
      .limit(limit)),
    ...(await orm
      .select({ page_id: p.id, row_id: rowsTable.id })
      .from(rowDocumentsTable)
      .innerJoin(rowsTable, eq(rowsTable.id, rowDocumentsTable.row_id))
      .innerJoin(p, eq(p.id, rowsTable.page_id))
      .where(and(eq(p.workspace_id, workspaceId), isNull(p.deleted_at), sql`${rowDocumentsTable.html} like ${like} escape '\\'`))
      .limit(limit)),
  ];
}
const linkNeedle = (pageId: string, rowId?: string | null) => (rowId ? `row=${rowId}` : `#page=${pageId}`);

// Entries of pages and records only, no comments, files or messages; a
// journal day's title is its date, which says nothing about its topic.
const TITLE_ENTRIES = "p.workspace_id=? AND p.deleted_at IS NULL AND p.archived_at IS NULL AND p.journal_date IS NULL AND s.row_id NOT LIKE '%:%'";
const TITLE_COUNT_MAX = 2_000;
async function similarByTitle(workspaceId: string, title: string): Promise<{ pageId: string; rowId: string | null; score: number }[]> {
  const words = titleWords(title);
  if (!words.length) return [];
  await indexReady();
  // The index finds three characters and more; shorter words (Chinese,
  // Japanese, Korean, Thai) are looked up in the titles themselves.
  const long = words.filter((w) => !isShortTerm(w)),
    short = words.filter(isShortTerm).slice(0, 4);
  const condition = (word: string) => {
    if (isShortTerm(word)) return { where: `${statement.instr("s.title", "?")}>0`, args: [word] };
    const match = textMatch([word], { titleOnly: true });
    return { where: match.where, args: match.whereArgs };
  };
  const total =
    (await one<{ n: number }>("SELECT (SELECT count(*) FROM pages WHERE workspace_id=? AND deleted_at IS NULL)+(SELECT count(*) FROM rows r JOIN pages p ON p.id=r.page_id WHERE p.workspace_id=? AND p.deleted_at IS NULL) n", workspaceId, workspaceId))?.n ?? 0;
  const weights = new Map<string, number>();
  for (const word of [...long, ...short]) {
    const { where, args } = condition(word);
    const count = (await one<{ n: number }>(`SELECT count(*) n FROM (SELECT 1 one FROM search_index s JOIN pages p ON p.id=s.page_id WHERE ${where} AND ${TITLE_ENTRIES} LIMIT ${TITLE_COUNT_MAX}) c`, ...args, workspaceId))?.n ?? 0;
    weights.set(word, wordWeight(word, Number(count), Number(total)));
  }
  type Hit = { page_id: string; row_id: string; title: string };
  const hits: Hit[] = [];
  if (long.length) {
    const match = textMatch(long, { titleOnly: true });
    hits.push(
      ...(await all<Hit>(
        `SELECT s.page_id,s.row_id,s.title FROM search_index s JOIN pages p ON p.id=s.page_id WHERE ${match.where} AND ${TITLE_ENTRIES} ORDER BY ${match.rank}${entryOrder()} LIMIT 80`,
        ...match.whereArgs,
        workspaceId,
        ...match.rankArgs,
      )),
    );
  }
  for (const word of short) {
    const { where, args } = condition(word);
    hits.push(...(await all<Hit>(`SELECT s.page_id,s.row_id,s.title FROM search_index s JOIN pages p ON p.id=s.page_id WHERE ${where} AND ${TITLE_ENTRIES} ORDER BY p.updated_at DESC${entryOrder()} LIMIT 40`, ...args, workspaceId)));
  }
  const found = new Map<string, { pageId: string; rowId: string | null; score: number }>();
  for (const hit of hits) {
    const score = titleMatch(weights, hit.title);
    if (score) found.set(key(hit.page_id, hit.row_id), { pageId: hit.page_id, rowId: hit.row_id || null, score });
  }
  return [...found.values()];
}

export async function relatedPages(user: Identity, pageId: string, rowId: string | null = null, limit = RELATED_LIMIT): Promise<{ items: RelatedItem[]; semantic: boolean }> {
  const page = rowId ? (await requireRow(user, pageId, rowId)).page : (await requirePage(user, pageId));
  if (await journalLocked(user, page)) return { items: [], semantic: false };
  const self = key(pageId, rowId);
  // A record's own sub-pages (pages.parent_row_id) are its structure, not
  // related pages – like the database the record lives in.
  const structure = new Set(rowId ? await recordSubPageIds(pageId, rowId) : []);
  const found = new Map<string, { pageId: string; rowId: string | null; score: number; reasons: Set<RelatedReason> }>();
  const add = (p: string, r: string | null | undefined, score: number, reason: RelatedReason) => {
    const k = key(p, r);
    // Not the page itself, nor – for a record – its own database or its own
    // sub-pages, nor a database's own records.
    if (k === self || (p === pageId && (!r || !rowId)) || (!r && structure.has(p))) return;
    const entry = found.get(k) || { pageId: p, rowId: r || null, score: 0, reasons: new Set<RelatedReason>() };
    entry.score += score;
    entry.reasons.add(reason);
    found.set(k, entry);
  };

  // Meaning: only when the AI may read the open page; hits through aiFilter.
  // The vector scan is limited per person (60 a minute, 600 an hour); past
  // that the panel shows links and tags only.
  let semantic = false;
  if (await aiMayRead(user, pageId, rowId) && allow(`related-semantic:${user.id}`, 60, 60_000) && allow(`related-semantic-hour:${user.id}`, 600, 3_600_000)) {
    const hits = await semanticNeighbours(user, page.workspace_id, pageId, rowId || "");
    const allowed = new Set((await aiFilter(user, hits.map((h) => ({ pageId: h.pageId, rowId: h.rowId || null })))).map((h) => key(h.pageId, h.rowId)));
    for (const hit of hits)
      if (allowed.has(key(hit.pageId, hit.rowId)) && hit.score > 0.2) {
        add(hit.pageId, hit.rowId, 4 * hit.score, "meaning");
        semantic = true;
      }
  }

  // Links from the page and pages linking to the same targets.
  const targets: { pageId: string; rowId: string | null }[] = [];
  for (const match of (await storedHtml(pageId, rowId)).matchAll(reference)) {
    const target = { pageId: match[1].toLowerCase(), rowId: match[2]?.toLowerCase() || null };
    if (!targets.some((t) => t.pageId === target.pageId && t.rowId === target.rowId)) targets.push(target);
  }
  for (const target of targets.slice(0, 40)) add(target.pageId, target.rowId, 3, "link");
  // Pages linking here are not counted (#602): "Verlinkt von" right above
  // lists them already; one that is related for another reason still shows.
  for (const target of targets.slice(0, 8))
    for (const source of await linkingTo(page.workspace_id, linkNeedle(target.pageId, target.rowId), 20)) add(source.page_id, source.row_id || null, 1.5, "shared-links");

  // Records: others in the same database with the same tags (only
  // properties the person may read).
  const fields = rowId ? (await fieldsOf(pageId)) : [];
  const own = rowId ? (await cellsOf(rowId)) : {};
  const hiddenFields = rowId ? await hiddenFieldsFor(user, page, fields) : new Set<string>();
  const tagFields = fields.flatMap((f) => {
    const mine = own[f.id];
    return f.type === "multiselect" && !hiddenFields.has(f.id) && Array.isArray(mine) && mine.length ? [{ id: f.id, mine }] : [];
  });
  if (tagFields.length)
    for (const row of await orm.select({ id: rowsTable.id, cells: rowsTable.cells }).from(rowsTable).where(and(eq(rowsTable.page_id, pageId), ne(rowsTable.id, rowId!))).limit(3000)) {
      let cells: Record<string, JsonValue | undefined> = {};
      try {
        cells = JSON.parse(row.cells);
      } catch {}
      let shared = 0;
      for (const f of tagFields) {
        const values = cells[f.id];
        if (Array.isArray(values)) shared += values.filter((v) => f.mine.includes(v)).length;
      }
      if (shared) add(pageId, row.id, Math.min(3, shared), "tags");
    }

  // Similar titles: the page's own words, weighed by how rare they are among
  // the workspace's titles, against those of the titles that have one.
  const title = rowId ? recordTitle(fields, own) : page.title;
  if (!page.journal_date && title !== ENCRYPTED_TITLE)
    for (const hit of await similarByTitle(page.workspace_id, title || "")) add(hit.pageId, hit.rowId, 2 * hit.score, "title");

  // What the person may see, best first.
  const seen = visibility(user);
  const items: RelatedItem[] = [];
  for (const entry of [...found.values()].sort((a, b) => b.score - a.score)) {
    if (items.length >= limit) break;
    if (!(await seen.visible(entry.pageId, entry.rowId))) continue;
    const target = (await seen.page(entry.pageId))!;
    items.push({
      pageId: entry.pageId,
      ...(!!entry.rowId && { rowId: entry.rowId, pageTitle: target.title }),
      title: entry.rowId ? recordTitle(await fieldsOf(entry.pageId), await cellsOf(entry.rowId)) : target.title,
      // Records their own icon (#96); empty: the client's record symbol.
      icon: entry.rowId ? (await orm.select({ icon: rowsTable.icon }).from(rowsTable).where(eq(rowsTable.id, entry.rowId)).limit(1))[0]?.icon || "" : target.icon || "file",
      kind: entry.rowId ? "row" : target.kind,
      reasons: [...entry.reasons],
      score: Math.round(entry.score * 100) / 100,
    });
  }
  return { items, semantic };
}

// ---- Duplicates ----

// Lower case, without accents and punctuation.
export function normalizeTitle(title: string) {
  return title
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("de")
    .replace(/ß/g, "ss")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
const bigrams = (text: string) => {
  const padded = ` ${text} `;
  const list: string[] = [];
  for (let i = 0; i < padded.length - 1; i++) list.push(padded.slice(i, i + 2));
  return list;
};
// Dice coefficient of character bigrams: 1 for equal titles.
export function titleSimilarity(a: string, b: string) {
  const x = normalizeTitle(a),
    y = normalizeTitle(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const left = bigrams(x),
    counts = new Map<string, number>();
  for (const g of bigrams(y)) counts.set(g, (counts.get(g) || 0) + 1);
  let shared = 0;
  for (const g of left) {
    const n = counts.get(g) || 0;
    if (n) {
      shared++;
      counts.set(g, n - 1);
    }
  }
  return (2 * shared) / (left.length + bigrams(y).length);
}
export const DUPLICATE_THRESHOLD = 0.72;

export type SimilarItem = { pageId: string; rowId?: string; title: string; pageTitle?: string; score: number };
export async function similarTitles(
  user: Identity,
  input: { workspaceId: string; title: string; databaseId?: string | null; excludePageId?: string | null; excludeRowId?: string | null },
  limit = 5,
): Promise<SimilarItem[]> {
  await requireMember(user, input.workspaceId);
  const wanted = normalizeTitle(input.title);
  if (wanted.length < 4) return [];
  const terms = [...new Set(wanted.split(" ").filter((w) => [...w].length >= 3))].slice(0, 8);
  if (!terms.length) return [];
  if (input.databaseId) {
    const database = await requirePage(user, input.databaseId);
    if (database.kind !== "database" || database.workspace_id !== input.workspaceId) return [];
  }
  await indexReady();
  const match = textMatch(terms, { titleOnly: true });
  // Raw: the full-text index (search-store's textMatch).
  const rows = (await all<{ page_id: string; row_id: string; title: string }>(
    `SELECT s.page_id,s.row_id,s.title FROM search_index s JOIN pages p ON p.id=s.page_id
     WHERE ${match.where} AND p.workspace_id=? AND p.deleted_at IS NULL AND COALESCE(p.synced,0)=0
       ${input.databaseId ? "AND s.page_id=? AND s.row_id<>''" : "AND s.row_id=''"}
     ORDER BY ${match.rank}${entryOrder()} LIMIT 60`,
    ...match.whereArgs,
    input.workspaceId,
    ...(input.databaseId ? [input.databaseId] : []),
    ...match.rankArgs,
  )).filter((r) => !/^[cmf]:/.test(r.row_id) && !(r.row_id ? r.row_id === input.excludeRowId : r.page_id === input.excludePageId));
  const seen = visibility(user);
  return await mapAsync((await filterAsync(rows
    .map((r) => ({ ...r, score: titleSimilarity(input.title, r.title) }))
    .filter((r) => r.score >= DUPLICATE_THRESHOLD)
    .sort((a, b) => b.score - a.score), async (r) => await seen.visible(r.page_id, r.row_id || null)))
    .slice(0, limit), async (r) => ({
      pageId: r.page_id,
      ...(!!r.row_id && { rowId: r.row_id, pageTitle: (await seen.page(r.page_id))!.title }),
      title: r.title,
      score: Math.round(r.score * 100) / 100,
    }));
}
