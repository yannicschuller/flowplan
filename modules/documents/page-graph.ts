// How pages and records hang together: links between documents (and
// embedded boards and databases) as a graph, and documents that name a page
// or record without linking it ("unlinked mentions"), which can be turned
// into a link with one click.
import { storedFieldsSchema } from "@/modules/shared/stored-fields";
import { z } from "zod";
import { parsedJson } from "@/modules/shared/json-value";
import { Transform } from "@tiptap/pm/transform";
import type { Node as PMNode } from "@tiptap/pm/model";
import { and, eq, isNull, sql as q } from "drizzle-orm";
import { all, one, sql } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { pageRole, requirePage } from "@/modules/workspaces/permissions";
import { journalLocked, lockedPageIds, requireUnlocked } from "@/modules/page-locks/page-locks";
import { htmlParagraphs } from "@/modules/document-model/text-diff";
import { rewriteDocument } from "@/modules/document-model/document-rewrite";
import { assertRowAccess, rowRoleResolver } from "@/modules/record-access/row-access";
import { requireRow } from "@/modules/record-access/require-row";
import { cellText } from "@/modules/shared/cell-text";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { HttpError } from "@/modules/platform/http-error";
import { aliasIndex, MIN_ALIAS_MENTION, pageAliases, recordAliases } from "@/modules/shared/aliases";
import { contentLocale } from "@/modules/platform/content-locale";
import { localeTag } from "@/modules/i18n/i18n";
import type { Field, Identity, Page } from "@/modules/shared/types";
import { filterAsync } from "@/modules/shared/each-async";

// A link to a page, a record (#page=…&row=…) or an embedded board, database
// or synced block. In stored HTML the "&" before row= is "&amp;".
const reference =
  /(?:#page=|data-whiteboard="|data-linked-source="|data-synced-block=")([0-9a-f-]{36})(?:&(?:amp;)?row=([0-9a-f-]{36}))?/gi;

type RecordSource = { id: string; page_id: string; html: string; cells: string; access: string; created_by: string | null };
// The records of the workspace this person may read, with their text.
async function readableRecords(user: Identity, workspaceId: string, readable: (page: Page) => (boolean) | Promise<boolean>) {
  const databases = new Map<string, { page: Page; fields: Field[]; visible: Awaited<ReturnType<typeof rowRoleResolver>> } | null>();
  const records = new Map<string, RecordSource & { title: string; database: Page }>();
  const r = rowsTable;
  const sources = (await orm
    .select({ id: r.id, page_id: pagesTable.id, cells: r.cells, access: r.access, created_by: r.created_by, html: q<string>`coalesce(${rowDocumentsTable.html},${r.content},'')` })
    .from(r)
    .innerJoin(pagesTable, eq(pagesTable.id, r.page_id))
    .leftJoin(rowDocumentsTable, eq(rowDocumentsTable.row_id, r.id))
    .where(and(eq(pagesTable.workspace_id, workspaceId), isNull(pagesTable.deleted_at), isNull(pagesTable.archived_at))));
  for (const row of sources) {
    if (!databases.has(row.page_id)) {
      // Raw: a whole page, it goes to pageRole and rowRoleResolver.
      const page = (await one<Page>("SELECT * FROM pages WHERE id=?", row.page_id))!;
      const fields = storedFieldsSchema.parse(JSON.parse((await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, page.id)).limit(1))[0]?.fields || "[]"));
      databases.set(page.id, (await readable(page)) ? { page, fields, visible: await rowRoleResolver(user, page) } : null);
    }
    const database = databases.get(row.page_id);
    if (!database || !database.visible(row)) continue;
    const cells = z.record(z.string(), parsedJson).parse(JSON.parse(row.cells));
    records.set(row.id, { ...row, database: database.page, title: cellText(cells[database.fields[0]?.id || "title"]) });
  }
  return records;
}

// Journal days in the graph: left out ("hide", one journal has hundreds),
// one dot per journal and month ("month") or each day ("show").
export type GraphDays = "hide" | "month" | "show";
type GraphNode = {
  id: string;
  title: string;
  icon: string;
  kind: string;
  links: number;
  // Records: their database.
  pageId?: string;
  pageTitle?: string;
  // A month of a journal: the journal to open and the month (YYYY-MM).
  journalId?: string;
  month?: string;
  days?: number;
};
const monthName = (month: string) =>
  new Intl.DateTimeFormat(localeTag(contentLocale()), {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${month}-01T00:00:00Z`));
export async function pageGraph(user: Identity, workspaceId: string, options: { days?: GraphDays } = {}) {
  const mode = options.days || "hide";
  const locked = await lockedPageIds(user, workspaceId);
  const readable = async (page: Page) => !locked.has(page.id) && !!(await pageRole(user, page));
  // Raw: whole pages, they go to pageRole.
  const pages = await filterAsync(await all<Page & { html: string | null }>(
    `SELECT p.*,d.html FROM pages p LEFT JOIN documents d ON d.page_id=p.id
     WHERE p.workspace_id=? AND p.deleted_at IS NULL AND p.archived_at IS NULL`,
    workspaceId,
  ), readable);
  const visible = new Map(pages.map((page) => [page.id, page]));
  const records = await readableRecords(user, workspaceId, readable);
  // A synced block counts as part of the page it was created on.
  const owner = (id: string) => {
    const page = visible.get(id);
    return page?.synced && page.parent_id && visible.has(page.parent_id) ? page.parent_id : id;
  };
  // A journal day (readable, below a readable journal): where it shows up.
  const dayOf = (page: Page | undefined) =>
    page?.journal_date && page.parent_id && visible.get(page.parent_id)?.kind === "journal" ? page : null;
  const months = new Map<string, GraphNode>();
  const place = (id: string): string | null => {
    const day = dayOf(visible.get(id));
    if (!day) return id;
    if (mode === "show") return id;
    if (mode === "hide") return null;
    const month = day.journal_date!.slice(0, 7);
    const key = `month:${day.parent_id}:${month}`;
    const journal = visible.get(day.parent_id!)!;
    const node = months.get(key) || {
      id: key,
      title: `${monthName(month)} · ${journal.title || "Ohne Titel"}`,
      icon: "day",
      kind: "journal-month",
      links: 0,
      journalId: journal.id,
      month,
      days: 0,
    };
    months.set(key, node);
    return key;
  };
  const edges = new Map<string, { from: string; to: string; kind: "link" | "parent" }>();
  const addEdge = (rawFrom: string, rawTo: string, kind: "link" | "parent") => {
    const from = place(rawFrom),
      to = place(rawTo);
    if (!from || !to || from === to) return;
    edges.set(`${from}>${to}${kind === "parent" ? ":p" : ""}`, { from, to, kind });
  };
  // Links from one text: to a record when it names one, else to the page.
  const linksFrom = (from: string, html: string) => {
    for (const match of html.matchAll(reference)) {
      const to = match[2] && records.has(match[2]) ? match[2] : owner(match[1]);
      if (to === from || (!visible.has(to) && !records.has(to))) continue;
      addEdge(from, to, "link");
    }
  };
  for (const page of pages) {
    linksFrom(owner(page.id), page.html || "");
    if (!page.synced && page.parent_id && visible.has(page.parent_id)) addEdge(page.parent_id, page.id, "parent");
  }
  for (const record of records.values()) if (record.html.includes("=")) linksFrom(record.id, record.html);
  const degree = new Map<string, number>();
  for (const edge of edges.values())
    if (edge.kind === "link")
      for (const id of [edge.from, edge.to]) degree.set(id, (degree.get(id) || 0) + 1);
  for (const page of pages) {
    const key = dayOf(page) && mode === "month" ? place(page.id) : null;
    if (key) months.get(key)!.days! += 1;
  }
  const nodes: GraphNode[] = [
    ...pages
      .filter((page) => !page.synced && (!dayOf(page) || mode === "show"))
      .map((page) => ({
        id: page.id,
        title: page.title || "Ohne Titel",
        icon: page.icon,
        kind: page.kind,
        links: degree.get(page.id) || 0,
      })),
    ...[...months.values()].map((node) => ({ ...node, links: degree.get(node.id) || 0 })),
    // Records only when they link or are linked; a database has many.
    ...[...records.values()]
      .filter((record) => degree.has(record.id))
      .map((record) => ({
        id: record.id,
        title: record.title || "Ohne Titel",
        icon: "",
        kind: "record",
        pageId: record.page_id,
        pageTitle: record.database.title,
        links: degree.get(record.id) || 0,
      })),
  ];
  const ids = new Set(nodes.map((node) => node.id));
  return {
    nodes,
    edges: [...edges.values()].filter((e) => ids.has(e.from) && ids.has(e.to)),
  };
}

const lower = (text: string) => text.toLocaleLowerCase("de");
function usableTitle(title: string) {
  const t = title.trim();
  return t.length >= 4 && t.length <= 120 && t !== "Ohne Titel" ? t : "";
}
type Target = { page: Page; rowId?: string };
// The matched alias is set when the text names the item by an alias.
type Mention = { id: string; rowId?: string; pageTitle?: string; title: string; icon: string; snippet: string; alias?: string };
async function recordInfo(page: Page, rowId: string) {
  const [row] = await orm.select({ cells: rowsTable.cells }).from(rowsTable).where(and(eq(rowsTable.id, rowId), eq(rowsTable.page_id, page.id))).limit(1);
  if (!row) return { title: "", aliases: [] };
  const fields = storedFieldsSchema.parse(JSON.parse((await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, page.id)).limit(1))[0]?.fields || "[]"));
  const cells = z.record(z.string(), parsedJson).parse(JSON.parse(row.cells));
  return { title: cellText(cells[fields[0]?.id || "title"]), aliases: recordAliases(fields, cells) };
}
const recordTitle = async (page: Page, rowId: string) => (await recordInfo(page, rowId)).title;
// The names an item is mentioned by: its title (found anywhere in a word,
// from four characters) and its aliases (as whole words, from two).
type Name = { text: string; alias: boolean };
async function namesOf(target: Target): Promise<Name[]> {
  const info = target.rowId ? (await recordInfo(target.page, target.rowId)) : { title: target.page.title, aliases: pageAliases(target.page) };
  const title = usableTitle(info.title);
  return [
    ...(title ? [{ text: title, alias: false }] : []),
    ...info.aliases
      .filter((alias) => [...alias].length >= MIN_ALIAS_MENTION && lower(alias) !== lower(title))
      .map((text) => ({ text, alias: true })),
  ];
}
const nameIndex = (text: string, name: Name) => (name.alias ? aliasIndex(text, name.text) : lower(text).indexOf(lower(name.text)));
function snippetOf(html: string, name: Name) {
  const paragraph = htmlParagraphs(html).find((p) => nameIndex(p, name) >= 0);
  if (!paragraph) return null;
  const at = nameIndex(paragraph, name),
    length = name.text.length;
  const start = Math.max(0, at - 50);
  return `${start ? "…" : ""}${paragraph.slice(start, at + length + 60)}${at + length + 60 < paragraph.length ? "…" : ""}`;
}
// Documents and record texts that contain the title or an alias of a page
// or record as text but do not link to it.
export async function unlinkedMentions(user: Identity, page: Page, rowId?: string) {
  const names = await namesOf({ page, rowId });
  const targetId = rowId || page.id;
  const found: Mention[] = [];
  const seen = new Set<string>();
  const resolvers = new Map<string, Awaited<ReturnType<typeof rowRoleResolver>> | null>();
  for (const name of names) {
    const alias = name.alias ? { alias: name.text } : {};
    // Raw: sql.instr() is the dialect's substring search; whole pages go to
    // pageRole (here and below).
    for (const doc of await all<Page & { html: string }>(
      `SELECT p.*,d.html FROM pages p JOIN documents d ON d.page_id=p.id
       WHERE p.workspace_id=? AND p.deleted_at IS NULL AND p.id!=? AND p.kind='document'
       AND ${sql.instr("lower(d.html)", "lower(?)")}>0 AND ${sql.instr("d.html", "?")}=0 LIMIT 200`,
      page.workspace_id,
      page.id,
      name.text,
      targetId,
    )) {
      if (seen.has(doc.id) || !(await pageRole(user, doc)) || await journalLocked(user, doc)) continue;
      const snippet = snippetOf(doc.html, name);
      if (!snippet) continue;
      seen.add(doc.id);
      const host = doc.synced && doc.parent_id ? (await one<Page>("SELECT * FROM pages WHERE id=?", doc.parent_id)) : null;
      found.push({
        id: doc.id,
        title: host ? `${host.title} (synchronisierter Block)` : doc.title,
        icon: shownPageIcon(host?.icon || doc.icon, (host || doc).kind),
        snippet,
        ...alias,
      });
      if (found.length >= 20) return found;
    }
    // Record texts, as far as the person may read the record.
    for (const row of await all<RecordSource & { db_title: string; db_icon: string }>(
      `SELECT r.id,r.page_id,r.cells,r.access,r.created_by,d.html,p.title db_title,p.icon db_icon
       FROM row_documents d JOIN rows r ON r.id=d.row_id JOIN pages p ON p.id=r.page_id
       WHERE p.workspace_id=? AND p.deleted_at IS NULL AND r.id!=?
       AND ${sql.instr("lower(d.html)", "lower(?)")}>0 AND ${sql.instr("d.html", "?")}=0 LIMIT 200`,
      page.workspace_id,
      targetId,
      name.text,
      targetId,
    )) {
      if (seen.has(row.id)) continue;
      if (!resolvers.has(row.page_id)) {
        const database = (await one<Page>("SELECT * FROM pages WHERE id=?", row.page_id))!;
        resolvers.set(row.page_id, await pageRole(user, database) && !(await journalLocked(user, database)) ? (await rowRoleResolver(user, database)) : null);
      }
      const visible = resolvers.get(row.page_id);
      if (!visible || !visible(row)) continue;
      const snippet = snippetOf(row.html, name);
      if (!snippet) continue;
      seen.add(row.id);
      const source = (await one<Page>("SELECT * FROM pages WHERE id=?", row.page_id))!;
      found.push({ id: row.page_id, rowId: row.id, pageTitle: row.db_title, title: await recordTitle(source, row.id) || "Ohne Titel", icon: shownPageIcon(row.db_icon, "database"), snippet, ...alias });
      if (found.length >= 20) return found;
    }
  }
  return found;
}

// Turns the first unlinked mention of the target's title in a document or a
// record's text into a link to the target (a page or a record).
export async function linkMention(
  user: Identity,
  source: { pageId: string; rowId?: string },
  target: { pageId: string; rowId?: string },
) {
  const sourcePage = await requirePage(user, source.pageId, true);
  const targetPage = await requirePage(user, target.pageId);
  // Like every other edit of a document; the title is compared with its text.
  await requireUnlocked(user, sourcePage);
  await requireUnlocked(user, targetPage);
  if (target.rowId) await requireRow(user, targetPage.id, target.rowId);
  if (sourcePage.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  if (source.rowId) {
    const [row] = await orm
      .select({ id: rowsTable.id, access: rowsTable.access, created_by: rowsTable.created_by })
      .from(rowsTable)
      .where(and(eq(rowsTable.id, source.rowId), eq(rowsTable.page_id, sourcePage.id)))
      .limit(1);
    if (!row) throw new HttpError(404, "Datensatz fehlt.");
    await assertRowAccess(user, sourcePage, row, true);
  } else if (sourcePage.kind !== "document") throw new HttpError(400, "Kein Dokument.");
  const names = await namesOf({ page: targetPage, rowId: target.rowId });
  if (!names.length) throw new HttpError(400, "Der Titel ist zu kurz zum Verlinken.");
  const href = target.rowId ? `/#page=${targetPage.id}&row=${target.rowId}` : `/#page=${targetPage.id}`;
  // The first mention by the title, else by an alias; the text stays as
  // written ("PAC" links to "Chauffage" and still reads "PAC").
  const result = await rewriteDocument(sourcePage.id, source.rowId ?? null, user.id, (doc) => {
    const ranges: { from: number; to: number }[] = [];
    for (const name of names) {
      doc.descendants((node: PMNode, pos: number) => {
        if (ranges.length) return false;
        if (!node.isText || !node.text) return true;
        if (node.marks.some((mark) => mark.type.name === "link" || mark.type.name === "code")) return false;
        const at = nameIndex(node.text, name);
        if (at >= 0) ranges.push({ from: pos + at, to: pos + at + name.text.length });
        return false;
      });
      if (ranges.length) break;
    }
    const range = ranges[0];
    if (!range) return null;
    const { from, to } = range;
    // A chip (#466) with the text as written and its formatting.
    const chip = doc.type.schema.nodes.pageLink;
    const $from = doc.resolve(from);
    if (chip && $from.parent.type.contentMatch.matchType(chip))
      return new Transform(doc).replaceWith(from, to, chip.create({ href, title: doc.textBetween(from, to) }, null, doc.nodeAt(from)?.marks ?? [])).doc;
    const link = doc.type.schema.marks.link.create({ href });
    return new Transform(doc).addMark(from, to, link).doc;
  });
  if (!result) throw new HttpError(409, "Die Erwähnung ist nicht mehr im Text.");
  return result.publish;
}
