// Titles of pages in link texts, for those who may open them only
// (lib/link-labels.ts). A document keeps one text per link for all its
// readers; whatever hands the text out – a page's answer, previews,
// exports, shared and published pages, AI and MCP – goes through here
// first: a link whose target this reader may not open and that shows the
// target's title shows a neutral label instead, and a placeholder a rename
// left (everyReaderMayOpen, lib/link-titles.ts) shows the current title to
// those who may. Any other wording is the author's own and stays.
//
// A target that is gone for everybody, or in the trash for somebody who
// could open it, keeps its text. Documents without page links are returned
// as they are, without a query.
import { BLOCK_LINK_SEPARATOR } from "./block-find";
import { recordTitle } from "./record-title";
import { all, one } from "./db";
import { appUrl } from "./auth";
import { contentLocale, ct } from "./content-locale";
import { pageRole } from "./permissions";
import { publicHiddenFieldIds } from "./field-access";
import { rowRoleResolver } from "./row-access";
import { pageShields } from "./journal-extras";
import { HIDDEN_LINK_LABELS, isLabelPlaceholder, labelWithTitle, pageLinksIn, relabelLinks, showsTitle } from "./link-labels";
import { documentPreview, type DocumentPreview } from "./document-preview";
import type { Field, Identity, Page } from "./types";
import { relabelMentions } from "./whiteboard-richtext";

export type LabelTarget = { pageId: string; rowId?: string };
// What a reader may know of a target: null when there is none. `shown`: of a
// record titled by linked records, the title with only those this reader may
// read; `title` has them all, to recognise it in a text.
type Known = { title: string; may: boolean; shown?: string } | null;
export type LabelReader = (target: LabelTarget) => Promise<Known>;
// The linked records a text names, of a target titled by them. Who stored the
// text may not have read them all.
const namesIn = (title: string) => title.replace(/\s+/g, " ").trim().split(", ").filter(Boolean);
function linkedNamesIn(text: string, known: NonNullable<Known>) {
  const names = known.shown === undefined ? [] : namesIn(known.title);
  return namesIn(text.split(BLOCK_LINK_SEPARATOR, 1)[0]).filter((name) => names.includes(name));
}
type RowPart = { id: string; access: string; created_by: string | null; cells: string };

const keyOf = (t: LabelTarget) => `${t.pageId}:${t.rowId || ""}`.toLowerCase();
// Nobody's name is written on a published page that did not have it
// (lib/shared-content.ts publicFieldIds).
const NO_PUBLIC_NAME = ["person", "created_by", "updated_by"];
type Named = (fields: Field[], cells: Record<string, unknown>) => Promise<string>;
async function rowTitle(pageId: string, stored: string, published: boolean, named: Named) {
  try {
    const fields = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId))?.fields || "[]") as Field[];
    const cells = JSON.parse(stored) as Record<string, unknown>;
    const title = published && NO_PUBLIC_NAME.includes(fields[0]?.type) ? "" : await named(fields, cells);
    return fields[0]?.type === "relation" ? { title: await linkedName(fields, cells, async () => true), shown: title } : { title };
  } catch {
    return { title: "" };
  }
}
// A title with the linked records it is made of that `may` lets through.
async function linkedName(fields: Field[], cells: Record<string, unknown>, may: (target: LabelTarget, fields: Field[]) => Promise<boolean>, depth = 0): Promise<string> {
  const field = fields[0];
  if (field?.type !== "relation") return await recordTitle(fields, cells);
  const names: string[] = [];
  // Also in a circle.
  for (const rowId of depth > 2 ? [] : [cells[field.id]].flat().slice(0, 10)) {
    const target = { pageId: field.relationPage || "", rowId: String(rowId) };
    const row = await one<{ cells: string; fields: string }>(
      "SELECT r.cells,d.fields FROM rows r JOIN databases d ON d.page_id=r.page_id JOIN pages p ON p.id=r.page_id WHERE r.id=? AND r.page_id=? AND p.deleted_at IS NULL",
      target.rowId,
      target.pageId,
    );
    const schema = JSON.parse(row?.fields || "[]") as Field[];
    if (row && (await may(target, schema))) names.push(await linkedName(schema, JSON.parse(row.cells), may, depth + 1));
  }
  return names.filter(Boolean).join(", ");
}
function reader(mayPage: (page: Page) => Promise<boolean>, mayRow: (page: Page, row: RowPart) => Promise<boolean>, { published = false, named = (fields, cells) => recordTitle(fields, cells) }: { published?: boolean; named?: Named } = {}): LabelReader {
  const known = new Map<string, Promise<Known>>();
  const pages = new Map<string, Promise<{ page: Page; may: boolean } | null>>();
  const pageOf = (id: string) => {
    if (!pages.has(id))
      pages.set(id, (async () => {
        const page = await one<Page>("SELECT * FROM pages WHERE id=?", id);
        return page ? { page, may: await mayPage(page) } : null;
      })());
    return pages.get(id)!;
  };
  const look = async (target: LabelTarget): Promise<Known> => {
    const found = await pageOf(target.pageId);
    if (!found) return null;
    if (!target.rowId) return { title: found.page.title || "", may: found.may };
    const row = await one<RowPart>("SELECT id,access,created_by,cells FROM rows WHERE id=? AND page_id=?", target.rowId, target.pageId);
    if (!row) return null;
    const may = found.may && (await mayRow(found.page, row));
    return { ...(await rowTitle(target.pageId, row.cells, published && may, named)), may };
  };
  return (target) => {
    const key = keyOf(target);
    if (!known.has(key)) known.set(key, look(target));
    return known.get(key)!;
  };
}

// A signed-in person: what they may open now.
export function memberLabels(user: Identity): LabelReader {
  const roles = new Map<string, Awaited<ReturnType<typeof rowRoleResolver>>>();
  return reader(
    async (page) => !!(await pageRole(user, page)),
    async (page, row) => {
      if (!roles.has(page.id)) roles.set(page.id, await rowRoleResolver(user, page));
      return !!roles.get(page.id)!(row);
    },
    { named: (fields, cells) => recordTitle(fields, cells, undefined, { reader: user }) },
  );
}
// A link or publication: its own pages, and of their databases the records
// everybody sees.
export function publicLabels(pageIds: ReadonlySet<string>): LabelReader {
  return reader(async (page) => pageIds.has(page.id), async (_page, row) => row.access !== "private", { published: true });
}
// What everybody sees who may read this document (the search index, a
// screen on the wall): only targets no reader of it is kept from.
export function commonLabels(source: LabelTarget, options: { quick?: boolean } = {}): LabelReader {
  const members = new Map<string, boolean>();
  return async (target) => {
    const found = await reader(async () => true, async () => true, { named: (fields, cells) => titleForReaders(source, fields, cells, options) })(target);
    if (!found) return null;
    const key = keyOf(target);
    if (!members.has(key)) members.set(key, await everyReaderMayOpen(source, target, options));
    return { ...found, may: members.get(key)! };
  };
}

// The text one reader sees on a link.
export async function linkLabel(read: LabelReader, target: LabelTarget, text: string, neutral = HIDDEN_LINK_LABELS[contentLocale()]) {
  const known = await read(target);
  if (!known) return text;
  const placeholder = isLabelPlaceholder(text);
  const linked = linkedNamesIn(text, known);
  if (known.may) {
    const title = known.shown ?? known.title;
    // Whoever made the link may have read more of the linked records.
    const more = linked.some((name) => !namesIn(title).includes(name));
    if (more && !title) return neutral && ct("Ohne Titel", "Untitled");
    return placeholder || more ? labelWithTitle(text, title) : text;
  }
  return placeholder || linked.length || showsTitle(text, known.title) ? neutral : text;
}
// The stored HTML of a document as one reader sees its page links.
export async function withLinkLabels(html: string, read: LabelReader, neutral?: string): Promise<string> {
  if (!html || !html.includes("#page=")) return html;
  const origin = new URL(appUrl()).origin;
  const labels = new Map<string, string>();
  const key = (link: { pageId: string; rowId?: string; text: string }) => `${keyOf(link)}\n${link.text}`;
  for (const link of pageLinksIn(html, origin))
    if (!labels.has(key(link))) labels.set(key(link), await linkLabel(read, link, link.text, neutral));
  return relabelLinks(html, (link) => labels.get(key(link)) ?? null, origin);
}
export const labelsFor = (user: Identity, html: string) => withLinkLabels(html, memberLabels(user));
// A record's preview (kept once for everybody, lib/record-previews.ts).
export async function previewFor(user: Identity, preview: DocumentPreview): Promise<DocumentPreview> {
  if (!preview.html.includes("#page=")) return preview;
  const html = await labelsFor(user, preview.html);
  return html === preview.html ? preview : { ...documentPreview(html), hasContent: preview.hasContent };
}

// The mentions in the texts of a whiteboard's elements (lib/whiteboard-richtext.ts)
// as one reader sees them.
export async function boardLabels(texts: Iterable<unknown>, read: LabelReader): Promise<(text: string) => string> {
  const labels = new Map<string, string>();
  const key = (mention: LabelTarget, text: string) => `${keyOf(mention)}\n${text}`;
  const asked: [LabelTarget, string][] = [];
  for (const text of texts) if (typeof text === "string") relabelMentions(text, (mention, label) => (asked.push([mention, label]), null));
  for (const [mention, text] of asked) if (!labels.has(key(mention, text))) labels.set(key(mention, text), await linkLabel(read, mention, text));
  return (text) => relabelMentions(text, (mention, label) => labels.get(key(mention, label)) ?? null);
}
export async function labelledItems<T extends { text?: string }>(items: T[], read: LabelReader): Promise<T[]> {
  const shown = await boardLabels(items.map((item) => item.text), read);
  return items.map((item) => (typeof item.text === "string" ? { ...item, text: shown(item.text) } : item));
}

// ---- Whether everybody who may read a document may open a target ----

type Place = { page: Page; pages: string[]; records: string[]; draft: boolean };
async function placeOf(pageId: string): Promise<Place | null> {
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", pageId);
  if (!page) return null;
  const place: Place = { page, pages: [], records: [], draft: false };
  for (let at: Page | undefined = page; at && !place.pages.includes(at.id); ) {
    place.pages.push(at.id);
    if (at.template_draft) place.draft = true;
    if (at.parent_row_id) place.records.push(at.parent_row_id);
    at = at.parent_id ? await one<Page>("SELECT * FROM pages WHERE id=?", at.parent_id) : undefined;
  }
  return place;
}
const inList = (ids: readonly string[]) => ids.map(() => "?").join(",");
// More people than this are not asked one by one: then the answer is no,
// which only means that readers get the title when they look, not in the text.
const MAX_ASKED = 100;

/**
 * Whether nobody who may read the document `source` (a page's, or with
 * `rowId` a record's) is kept from `target`: members, guests and the
 * readers of its links and publications. When in doubt: false.
 * `quick`: without asking for each person (the search index).
 */
export async function everyReaderMayOpen(source: LabelTarget, target: LabelTarget, options: { quick?: boolean } = {}): Promise<boolean> {
  if (keyOf(source) === keyOf(target)) return true;
  const from = await placeOf(source.pageId),
    to = await placeOf(target.pageId);
  if (!from || !to || from.page.workspace_id !== to.page.workspace_id || (to.draft && !from.draft)) return false;
  const shields = await pageShields(target.pageId);
  if (shields.size) {
    const there = await pageShields(source.pageId);
    if ([...shields].some((s) => !there.has(s))) return false;
  }
  // Links and publications that show the source show the target too.
  if (!(await sharedAlike(source, from, target))) return false;
  const own = async (rowId: string) => (await one<{ access: string }>("SELECT access FROM rows WHERE id=?", rowId))?.access !== "inherit";
  let limited = false;
  for (const record of target.rowId ? [...to.records, target.rowId] : to.records)
    if (!from.records.includes(record) && record !== source.rowId && (await own(record))) limited = true;
  if (!limited && from.page.space_id === to.page.space_id) {
    // The same space: only a page shared on its own has further readers.
    const shared = await all<{ resource_id: string }>(`SELECT DISTINCT resource_id FROM grants WHERE resource_kind='page' AND resource_id IN (${inList(from.pages)})`, ...from.pages);
    if (shared.every((g) => to.pages.includes(g.resource_id))) return true;
  }
  if (options.quick) return false;
  const people = await all<Identity>(
    "SELECT u.* FROM users u JOIN members m ON m.user_id=u.id WHERE m.workspace_id=? AND u.disabled=0 LIMIT ?",
    from.page.workspace_id,
    MAX_ASKED + 1,
  );
  if (people.length > MAX_ASKED) return false;
  const row = (rowId: string) => one<RowPart>("SELECT id,access,created_by,cells FROM rows WHERE id=?", rowId);
  const [fromRow, toRow] = [source.rowId ? await row(source.rowId) : null, target.rowId ? await row(target.rowId) : null];
  const may = async (person: Identity, page: Page, record: RowPart | null | undefined) =>
    !!(await pageRole(person, page)) && (!record || !!(await rowRoleResolver(person, page))(record));
  for (const person of people) if ((await may(person, from.page, fromRow)) && !(await may(person, to.page, toRow))) return false;
  return true;
}

async function sharedAlike(source: LabelTarget, from: Place, target: LabelTarget) {
  // Links to single records serve the record (and pages below it) alone.
  const records = source.rowId ? [source.rowId, ...from.records] : from.records;
  if (records.length && (await one(`SELECT 1 FROM record_shares WHERE row_id IN (${inList(records)}) LIMIT 1`, ...records))) return false;
  const tokens = await all<{ token: string }>(
    `SELECT token FROM share_links WHERE root_id IN (${inList(from.pages)})
     UNION SELECT public_token token FROM pages WHERE public_token IS NOT NULL AND id IN (${inList(from.pages)})
     UNION SELECT p.public_token token FROM publications s JOIN pages p ON p.id=s.page_id WHERE p.public_token IS NOT NULL AND s.space_id=?`,
    ...from.pages,
    ...from.pages,
    from.page.space_id,
  );
  if (!tokens.length) return true;
  // Loaded when needed: lib/publication.ts imports this module.
  const { servedPageIds } = await import("./publication");
  for (const { token } of tokens) {
    const served = await servedPageIds(token);
    if (served.has(source.pageId) && !served.has(target.pageId)) return false;
  }
  return true;
}

/**
 * A record's title for a text that stays and that others read (a page's
 * title, a task): of linked records only those no reader of `source` is kept
 * from, so it may be "".
 */
export async function titleForReaders(source: LabelTarget, fields: Field[], cells: Record<string, unknown>, options: { quick?: boolean } = {}): Promise<string> {
  if (fields[0]?.type !== "relation") return await recordTitle(fields, cells);
  const open = (list: Field[]) => !publicHiddenFieldIds(list).has(list[0]?.id);
  return open(fields) ? await linkedName(fields, cells, async (target, schema) => open(schema) && (await everyReaderMayOpen(source, target, options))) : "";
}
