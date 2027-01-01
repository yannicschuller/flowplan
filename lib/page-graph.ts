// How pages and records hang together: links between documents (and
// embedded boards and databases) as a graph, and documents that name a page
// or record without linking it ("unlinked mentions"), which can be turned
// into a link with one click.
import { discoveryFilter } from "./discovery-lists-server";
import { Transform } from "@tiptap/pm/transform";
import type { Node as PMNode } from "@tiptap/pm/model";
import { all, one, sql } from "./db";
import { isGuest, pageRole, requirePage, workspaceRoles } from "./permissions";
import { journalLocked, lockedPageIds, requireUnlocked } from "./journal-extras";
import { htmlParagraphs } from "./version-history";
import { rewriteDocument } from "./document-rewrite";
import { assertRowAccess, rowRoleResolver } from "./row-access";
import { requireRow } from "./row-documents";
import { hiddenFieldsFor } from "./field-access";
import { visibleSpaces } from "./space-order";
import { spaceDescendants } from "./subspace-tree";
import { cellText } from "./cell-text";
import { shownPageIcon } from "./page-link-icons";
import { HttpError } from "./auth";
import { aliasIndex, MIN_ALIAS_MENTION, pageAliases, recordAliases } from "./aliases";
import { contentLocale } from "./content-locale";
import { localeTag } from "./i18n";
import type { Field, Identity, Page } from "./types";
import { filterAsync } from "./each-async";
import { labelsFor } from "./link-labels-server";

// A link to a page, a record (#page=…&row=…) or an embedded board, database
// or synced block. In stored HTML the "&" before row= is "&amp;".
const reference =
  /(?:#page=|data-whiteboard="|data-linked-source="|data-synced-block=")([0-9a-f-]{36})(?:&(?:amp;)?row=([0-9a-f-]{36}))?/gi;

type RecordSource = { id: string; page_id: string; html: string; cells: string; access: string; created_by: string | null };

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
type EdgeKind = "link" | "relation" | "parent";
type GraphEdge = { from: string; to: string; kind: EdgeKind };
export type GraphOptions = {
  days?: GraphDays;
  // Only these places (#1956): spaces with their sub-spaces, databases with
  // their records. Neither given: the whole workspace.
  spaces?: string[];
  databases?: string[];
  // With places: also what is directly linked with something in them.
  linked?: boolean;
  // Lines from relation properties between records.
  relations?: boolean;
};
// Places per kind in one request.
export const GRAPH_MAX_PLACES = 50;
// How much one graph shows: the browser lays the dots out and draws them.
// The best connected dots and what they are linked with stay; `omitted` says what is missing.
export const GRAPH_MAX_NODES = 2_000;
export const GRAPH_MAX_LINES = 6_000;
// Dots left out: linked ones, those that only sit below or above another
// page, and those without any connection. lines: whether some are missing.
export type GraphOmitted = { linked: number; below: number; alone: number; lines: boolean };
// Links read per record and property (as lib/whiteboard-relation-graph-server.ts)
// and lines from relations collected before the rest is left out.
const MAX_RELATION_LINKS = 500;
const MAX_RELATION_LINES = 100_000;
const monthName = (month: string) =>
  new Intl.DateTimeFormat(localeTag(contentLocale()), {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${month}-01T00:00:00Z`));
// Texts without any link are not read (`reference` above).
const mayLink = (html: string) => `(${["#page=", "data-whiteboard=", "data-linked-source=", "data-synced-block="].map((s) => `${html} LIKE '%${s}%'`).join(" OR ")})`;

export async function pageGraph(user: Identity, workspaceId: string, options: GraphOptions = {}) {
  const mode = options.days || "hide";
  const filtered = !!(options.spaces?.length || options.databases?.length);
  const around = filtered && !!options.linked;
  const locked = await lockedPageIds(user, workspaceId);
  await workspaceRoles(user, workspaceId);
  // Workflow pages are not for guests (lib/bootstrap-pages.ts).
  const guest = await isGuest(user, workspaceId);
  const pages = await filterAsync(
    await all<Page>("SELECT * FROM pages WHERE workspace_id=? AND deleted_at IS NULL AND archived_at IS NULL", workspaceId),
    async (page) => !locked.has(page.id) && !(guest && page.kind === "workflow") && !!(await pageRole(user, page)),
  );
  const visible = new Map(pages.map((page) => [page.id, page]));

  // The places to choose from: only what this person sees. A chosen id that
  // is not among them counts for nothing, whether it exists or not.
  const spaces = (await visibleSpaces(user, workspaceId, new Set(pages.map((page) => page.space_id)))).filter((s) => !s.deleted_at && !(s as { encrypted?: number }).encrypted);
  const databases = new Map(pages.filter((page) => page.kind === "database" && !page.synced).map((page) => [page.id, page]));
  const shownSpaces = new Set(spaces.map((s) => s.id));
  const places = {
    spaces: spaces.map((s) => ({ id: s.id, name: s.name, icon: s.icon, parentId: s.parent_id && shownSpaces.has(s.parent_id) ? s.parent_id : null })),
    databases: [...databases.values()].map((d) => ({ id: d.id, title: d.title || "Ohne Titel", icon: d.icon, spaceId: shownSpaces.has(d.space_id) ? d.space_id : null })),
  };
  const inSpaces = new Set((options.spaces || []).filter((s) => shownSpaces.has(s)).flatMap((s) => [s, ...spaceDescendants(spaces, s).map((below) => below.id)]));
  const chosen = new Set((options.databases || []).filter((d) => databases.has(d)));
  // A page in a chosen place: in the space, or the database itself and the
  // pages below its records.
  const insideOf = new Map<string, boolean>();
  const inside = (id: string): boolean => {
    if (!filtered) return true;
    const known = insideOf.get(id);
    if (known !== undefined) return known;
    insideOf.set(id, false);
    const page = visible.get(id);
    const result = !!page && (inSpaces.has(page.space_id) || chosen.has(id) || (!!page.parent_id && chosen.size > 0 && belowChosen(page.parent_id)));
    insideOf.set(id, result);
    return result;
  };
  const belowChosen = (start: string) => {
    const seen = new Set<string>();
    for (let id: string | null | undefined = start; id && !seen.has(id); id = visible.get(id)?.parent_id) {
      if (chosen.has(id)) return true;
      seen.add(id);
    }
    return false;
  };

  // The records this person may read: of every database, or only of the
  // chosen places when nothing beyond them can show.
  const records = new Map<string, Pick<RecordSource, "id" | "page_id">>();
  const read = [...databases.keys()].filter((id) => around || inside(id));
  for (const id of read) {
    const role = await rowRoleResolver(user, databases.get(id)!);
    for (const row of await all<Omit<RecordSource, "html" | "cells">>("SELECT id,page_id,access,created_by FROM rows WHERE page_id=? ORDER BY position,id", id))
      if (role(row)) records.set(row.id, { id: row.id, page_id: row.page_id });
  }

  // A synced block counts as part of the page it was created on.
  const owner = (id: string) => {
    const page = visible.get(id);
    return page?.synced && page.parent_id && visible.has(page.parent_id) ? page.parent_id : id;
  };
  // A journal day (readable, below a readable journal): where it shows up.
  const dayOf = (page: Page | undefined) =>
    page?.journal_date && page.parent_id && visible.get(page.parent_id)?.kind === "journal" ? page : null;
  const months = new Map<string, GraphNode>();
  // The dot a page or record shows as: null when it has none.
  const place = (id: string): string | null => {
    if (records.has(id)) return id;
    const page = visible.get(id);
    if (!page || page.synced) return null;
    const day = dayOf(page);
    if (!day || mode === "show") return id;
    if (mode === "hide") return null;
    const month = day.journal_date!.slice(0, 7);
    const key = `month:${day.parent_id}:${month}`;
    const journal = visible.get(day.parent_id!)!;
    if (!months.has(key))
      months.set(key, {
        id: key,
        title: `${monthName(month)} · ${journal.title || "Ohne Titel"}`,
        icon: "day",
        kind: "journal-month",
        links: 0,
        journalId: journal.id,
        month,
        days: 0,
      });
    return key;
  };
  const inPlace = (node: string) => inside(records.get(node)?.page_id ?? months.get(node)?.journalId ?? node);

  const edges = new Map<string, GraphEdge>();
  const addEdge = (rawFrom: string, rawTo: string, kind: EdgeKind) => {
    const from = place(rawFrom),
      to = place(rawTo);
    if (!from || !to || from === to) return;
    // Both sides of a two-way relation are one line.
    const key = kind === "relation" ? `${[from, to].sort().join(">")}:r` : `${from}>${to}${kind === "parent" ? ":p" : ""}`;
    if (!edges.has(key)) edges.set(key, { from, to, kind });
  };
  // Links from one text: to the record it names, else to the page. A record
  // that is gone or not readable is no link, not even one to its database.
  const linksFrom = (from: string, html: string) => {
    for (const match of html.matchAll(reference)) {
      const to = match[2] ? (records.has(match[2]) ? match[2] : null) : owner(match[1]);
      if (to && to !== from) addEdge(from, to, "link");
    }
  };
  const textsOf = around || !filtered ? pages.map((p) => p.id) : pages.filter((p) => inside(owner(p.id))).map((p) => p.id);
  for (const doc of await all<{ page_id: string; html: string }>(
    `SELECT d.page_id,d.html FROM documents d WHERE d.page_id IN ${sql.jsonValues()} AND ${mayLink("d.html")}`,
    JSON.stringify(textsOf),
  ))
    linksFrom(owner(doc.page_id), doc.html);
  for (const id of read)
    for (const row of await all<{ id: string; html: string }>(
      `SELECT r.id,COALESCE(d.html,r.content,'') html FROM rows r LEFT JOIN row_documents d ON d.row_id=r.id WHERE r.page_id=? AND ${mayLink("COALESCE(d.html,r.content,'')")}`,
      id,
    ))
      if (records.has(row.id)) linksFrom(row.id, row.html);
  let linesCut = false;
  if (options.relations) await relationEdges();
  // Relation properties this person sees, between records they may read.
  async function relationEdges() {
    let count = 0;
    const reads = new Set(read);
    for (const id of read) {
      const page = databases.get(id)!;
      const stored = await storedFields(id);
      const hidden = await hiddenFieldsFor(user, page, stored);
      const relations = stored.filter((f) => f.type === "relation" && f.relationPage && reads.has(f.relationPage) && !hidden.has(f.id));
      if (!relations.length) continue;
      for (const row of await all<{ id: string; cells: string }>("SELECT id,cells FROM rows WHERE page_id=?", id)) {
        if (!records.has(row.id)) continue;
        const cells = JSON.parse(row.cells) as Record<string, unknown>;
        for (const field of relations) {
          const value = cells[field.id];
          if (!Array.isArray(value)) continue;
          let links = 0;
          for (const target of value) {
            // An id that leads nowhere (gone, or not readable) is not counted.
            if (typeof target !== "string" || records.get(target)?.page_id !== field.relationPage) continue;
            if (++links > MAX_RELATION_LINKS || ++count > MAX_RELATION_LINES) {
              linesCut = true;
              if (count > MAX_RELATION_LINES) return;
              break;
            }
            addEdge(row.id, target, "relation");
          }
        }
      }
    }
  }
  for (const page of pages) if (!page.synced && page.parent_id && visible.has(page.parent_id)) addEdge(page.parent_id, page.id, "parent");
  if (mode === "month")
    for (const page of pages) {
      const key = dayOf(page) && place(page.id);
      if (key) months.get(key)!.days! += 1;
    }

  // What shows: everything in the places, with `linked` also the other end
  // of their links and relations.
  const near = new Set<string>();
  if (around)
    for (const edge of edges.values())
      if (edge.kind !== "parent" && inPlace(edge.from) !== inPlace(edge.to)) near.add(inPlace(edge.from) ? edge.to : edge.from);
  const shows = (id: string) => near.has(id) || inPlace(id);
  const lines: GraphEdge[] = [],
    parents: GraphEdge[] = [];
  const degree = new Map<string, number>(),
    family = new Set<string>();
  for (const edge of edges.values()) {
    if (!shows(edge.from) || !shows(edge.to)) continue;
    (edge.kind === "parent" ? parents : lines).push(edge);
    for (const id of [edge.from, edge.to])
      if (edge.kind === "parent") family.add(id);
      else degree.set(id, (degree.get(id) || 0) + 1);
  }
  const candidates = [
    ...pages.filter((page) => !page.synced && (!dayOf(page) || mode === "show")).map((page) => page.id),
    ...months.keys(),
    // Records only when they are connected, a database has many – all of
    // them when the database itself was chosen.
    ...[...records.values()].filter((r) => degree.has(r.id) || chosen.has(r.page_id)).map((r) => r.id),
  ].filter(shows);
  const omitted: GraphOmitted = { linked: 0, below: 0, alone: 0, lines: linesCut };
  const rank = (id: string) => (degree.get(id) || 0) * 2 + (family.has(id) ? 1 : 0);
  let kept = new Set(candidates);
  if (candidates.length > GRAPH_MAX_NODES) {
    kept = connectedFirst([...candidates].sort((a, b) => rank(b) - rank(a)), lines, GRAPH_MAX_NODES);
    for (const id of candidates) if (!kept.has(id)) omitted[degree.has(id) ? "linked" : family.has(id) ? "below" : "alone"]++;
  }
  const between = (list: GraphEdge[]) => list.filter((e) => kept.has(e.from) && kept.has(e.to));
  let drawn = between(lines);
  if (drawn.length > GRAPH_MAX_LINES) {
    omitted.lines = true;
    // Links before relations, and first one line for every dot.
    drawn.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "link" ? -1 : 1));
    const tied = new Set<string>(),
      first: GraphEdge[] = [],
      rest: GraphEdge[] = [];
    for (const edge of drawn) {
      (tied.has(edge.from) && tied.has(edge.to) ? rest : first).push(edge);
      tied.add(edge.from).add(edge.to);
    }
    drawn = [...first, ...rest].slice(0, GRAPH_MAX_LINES);
  }

  const titles = await recordTitles([...kept].filter((id) => records.has(id)), records);
  const nodes = candidates.filter((id) => kept.has(id)).map((id): GraphNode => {
    const links = degree.get(id) || 0;
    const month = months.get(id);
    if (month) return { ...month, links };
    const record = records.get(id);
    if (record) return { id, title: titles.get(id) || "Ohne Titel", icon: "", kind: "record", pageId: record.page_id, pageTitle: databases.get(record.page_id)!.title, links };
    const page = visible.get(id)!;
    return { id, title: page.title || "Ohne Titel", icon: page.icon, kind: page.kind, links };
  });
  return { nodes, edges: [...drawn, ...between(parents)], places, omitted };
}
// `max` of `sorted` (best connected first): a quarter by their connections
// alone, then what these are linked with, nearest first, so that the dots
// that stay keep their lines; then the next in order.
function connectedFirst(sorted: string[], lines: GraphEdge[], max: number) {
  const next = new Map<string, string[]>(sorted.map((id) => [id, []]));
  for (const { from, to } of lines) {
    next.get(from)?.push(to);
    next.get(to)?.push(from);
  }
  const kept = new Set(sorted.slice(0, max >> 2));
  const spread = (from: string[]) => {
    for (let i = 0; i < from.length; i++)
      for (const other of next.get(from[i])!) {
        if (kept.has(other)) continue;
        if (kept.size >= max) return;
        kept.add(other);
        from.push(other);
      }
  };
  spread([...kept]);
  for (const id of sorted) {
    if (kept.size >= max) break;
    if (kept.has(id)) continue;
    kept.add(id);
    spread([id]);
  }
  return kept;
}
const storedFields = async (pageId: string) =>
  JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId))?.fields || "[]") as Field[];
async function recordTitles(ids: string[], records: ReadonlyMap<string, { page_id: string }>) {
  const titles = new Map<string, string>();
  const first = new Map<string, string>();
  for (const row of ids.length ? await all<{ id: string; cells: string }>(`SELECT id,cells FROM rows WHERE id IN ${sql.jsonValues()}`, JSON.stringify(ids)) : []) {
    const database = records.get(row.id)!.page_id;
    if (!first.has(database)) first.set(database, (await storedFields(database))[0]?.id || "title");
    titles.set(row.id, cellText((JSON.parse(row.cells) as Record<string, unknown>)[first.get(database)!]));
  }
  return titles;
}

const lower = (text: string) => text.toLocaleLowerCase("de");
function usableTitle(title: string) {
  const t = title.trim();
  return t.length >= 4 && t.length <= 120 && t !== "Ohne Titel" ? t : "";
}
type Target = { page: Page; rowId?: string };
// The matched alias is set when the text names the item by an alias.
type Mention = { id: string; rowId?: string; pageTitle?: string; title: string; icon: string; snippet: string; alias?: string; space?: { id: string; name: string } };
async function recordInfo(page: Page, rowId: string) {
  const row = await one<{ cells: string }>("SELECT cells FROM rows WHERE id=? AND page_id=?", rowId, page.id);
  if (!row) return { title: "", aliases: [] as string[] };
  const fields = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", page.id))?.fields || "[]") as Field[];
  const cells = JSON.parse(row.cells) as Record<string, unknown>;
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
// or record as text but do not link to it – without those the person left
// out of these lists (#2011, lib/discovery-lists.ts).
export async function unlinkedMentions(user: Identity, page: Page, rowId?: string) {
  const names = await namesOf({ page, rowId });
  const filter = names.length ? await discoveryFilter(user, page, rowId) : null;
  const elsewhere = filter?.spaces.length ? ` AND p.space_id NOT IN ${sql.jsonValues()}` : "";
  const elsewhereArgs = elsewhere ? [JSON.stringify(filter!.spaces)] : [];
  const targetId = rowId || page.id;
  const found: Mention[] = [];
  const seen = new Set<string>();
  const resolvers = new Map<string, Awaited<ReturnType<typeof rowRoleResolver>> | null>();
  for (const name of names) {
    const alias = name.alias ? { alias: name.text } : {};
    for (const doc of await all<Page & { html: string }>(
      `SELECT p.*,d.html FROM pages p JOIN documents d ON d.page_id=p.id
       WHERE p.workspace_id=? AND p.deleted_at IS NULL AND p.id!=? AND p.kind='document'${elsewhere}
       AND ${sql.instr("lower(d.html)", "lower(?)")}>0 AND ${sql.instr("d.html", "?")}=0 LIMIT 200`,
      page.workspace_id,
      page.id,
      ...elsewhereArgs,
      name.text,
      targetId,
    )) {
      if (seen.has(doc.id) || !(await pageRole(user, doc)) || await journalLocked(user, doc)) continue;
      const snippet = snippetOf(await labelsFor(user, doc.html), name);
      if (!snippet) continue;
      seen.add(doc.id);
      const host = doc.synced && doc.parent_id ? (await one<Page>("SELECT * FROM pages WHERE id=?", doc.parent_id)) : null;
      found.push({
        id: doc.id,
        title: host ? `${host.title} (synchronisierter Block)` : doc.title,
        icon: shownPageIcon(host?.icon || doc.icon, (host || doc).kind),
        snippet,
        ...alias,
        space: filter?.space(doc),
      });
      if (found.length >= 20) return found;
    }
    // Record texts, as far as the person may read the record.
    for (const row of await all<RecordSource & { db_title: string; db_icon: string; space_id: string }>(
      `SELECT r.id,r.page_id,r.cells,r.access,r.created_by,d.html,p.title db_title,p.icon db_icon,p.space_id
       FROM row_documents d JOIN rows r ON r.id=d.row_id JOIN pages p ON p.id=r.page_id
       WHERE p.workspace_id=? AND p.deleted_at IS NULL AND r.id!=?${elsewhere}
       AND ${sql.instr("lower(d.html)", "lower(?)")}>0 AND ${sql.instr("d.html", "?")}=0 LIMIT 200`,
      page.workspace_id,
      targetId,
      ...elsewhereArgs,
      name.text,
      targetId,
    )) {
      if (seen.has(row.id) || filter?.leavesOut(row, row.id)) continue;
      if (!resolvers.has(row.page_id)) {
        const database = (await one<Page>("SELECT * FROM pages WHERE id=?", row.page_id))!;
        resolvers.set(row.page_id, await pageRole(user, database) && !(await journalLocked(user, database)) ? (await rowRoleResolver(user, database)) : null);
      }
      const visible = resolvers.get(row.page_id);
      if (!visible || !visible(row)) continue;
      const snippet = snippetOf(await labelsFor(user, row.html), name);
      if (!snippet) continue;
      seen.add(row.id);
      const source = (await one<Page>("SELECT * FROM pages WHERE id=?", row.page_id))!;
      found.push({ id: row.page_id, rowId: row.id, pageTitle: row.db_title, title: await recordTitle(source, row.id) || "Ohne Titel", icon: shownPageIcon(row.db_icon, "database"), snippet, ...alias, space: filter?.space(row) });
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
    const row = await one<{ id: string; access: string; created_by: string }>(
      "SELECT id,access,created_by FROM rows WHERE id=? AND page_id=?",
      source.rowId,
      sourcePage.id,
    );
    if (!row) throw new HttpError(404, "Datensatz fehlt.");
    await assertRowAccess(user, sourcePage, row, true);
  } else if (sourcePage.kind !== "document") throw new HttpError(400, "Kein Dokument.");
  const names = await namesOf({ page: targetPage, rowId: target.rowId });
  if (!names.length) throw new HttpError(400, "Der Titel ist zu kurz zum Verlinken.");
  const href = target.rowId ? `/#page=${targetPage.id}&row=${target.rowId}` : `/#page=${targetPage.id}`;
  // The first mention by the title, else by an alias; the text stays as
  // written ("PAC" links to "Chauffage" and still reads "PAC").
  const result = await rewriteDocument(sourcePage.id, source.rowId ?? null, user.id, (doc) => {
    let range: { from: number; to: number } | null = null;
    for (const name of names) {
      doc.descendants((node: PMNode, pos: number) => {
        if (range) return false;
        if (!node.isText || !node.text) return true;
        if (node.marks.some((mark) => mark.type.name === "link" || mark.type.name === "code")) return false;
        const at = nameIndex(node.text, name);
        if (at >= 0) range = { from: pos + at, to: pos + at + name.text.length };
        return false;
      });
      if (range) break;
    }
    if (!range) return null;
    const { from, to } = range as { from: number; to: number };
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
