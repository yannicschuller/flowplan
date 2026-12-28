// What uses a tag (#1874): for "Unbenutzte Tags löschen", the counts before
// several tags are merged or deleted, and the MCP tool list_tags. "Unused"
// has to be right rather than generous – a tag counts as used when anything
// that can be read names it:
//
// - pages: pages carrying it, those in the trash too (restored, they keep it);
// - records: records of tag-backed properties (#79), of private spaces and
//   the trash's databases too;
// - elsewhere: places that name it without carrying it – texts (chips, query
//   blocks, "Unterseiten" with a tag), collections, filters and automations
//   of databases, personal filters, dashboards, workflows, page, record and
//   journal templates, records in the trash. By name where they store the
//   name: every tag of that name then counts as used;
// - below: tags below it (a path, #1045) that are used themselves.
//
// End-to-end encrypted spaces have no tags, no databases and no blocks that
// name one, so nothing is used there that this misses. Saved versions of
// pages do not count: a restored one brings no tags back.
//
// Only numbers leave this module: what names a tag may be private.
import * as Y from "yjs";
import { all, sql } from "./db";
import { conditions, parseQuery } from "./collection-query";
import { cleanTagName, foldName, isTagField, type PageTag } from "./page-properties";
import { workspaceTags } from "./page-properties-server";
import { tagCredits } from "./tag-paths";
import type { Field } from "./types";
import { draftGraph } from "./workflows/draft";

export type TagUsage = { pages: number; records: number; elsewhere: number; below: number };
export const isUnused = (u: TagUsage) => !u.pages && !u.records && !u.elsewhere && !u.below;

const parsed = (text: string | null | undefined): unknown => {
  try {
    return JSON.parse(text || "null");
  } catch {
    return null;
  }
};
const unescape = (value: string) =>
  value.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const MARKERS = ["data-tag=", "data-query-block=", "data-sub-pages="] as const;
const inHtml = (html: string) => MARKERS.some((m) => html.includes(m));

// The tags (ids or names) one place names. `fields`: the tag-backed
// properties; what is stored for one of them are names of tags.
function namedIn(value: unknown, fields: ReadonlySet<string>, out = new Set<string>()): Set<string> {
  const strings = (v: unknown): void => {
    if (typeof v === "string") out.add(v);
    else if (v && typeof v === "object") for (const x of Object.values(v)) strings(x);
  };
  const query = (text: string) => {
    for (const c of conditions(parseQuery(text).node)) if (c.type === "tag") out.add(c.value);
  };
  const html = (text: string) => {
    for (const m of text.matchAll(/data-tag=["']([^"']+)["']/g)) out.add(m[1]);
    for (const m of text.matchAll(/data-(?:query-block|sub-pages)=(?:"([^"]*)"|'([^']*)')/g)) walk(parsed(unescape(m[1] ?? m[2] ?? "")));
  };
  const walk = (v: unknown): void => {
    if (typeof v === "string") {
      if (inHtml(v)) html(v);
      return;
    }
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== "object") return;
    const entry = v as Record<string, unknown>;
    // A condition or an action on a tag-backed property.
    if (typeof entry.field === "string" && fields.has(entry.field)) strings(entry);
    for (const [key, inner] of Object.entries(entry)) {
      if (fields.has(key)) strings(inner);
      else if (key === "query" && typeof inner === "string") query(inner);
      else if (key === "tag" && typeof inner === "string") out.add(inner);
      else if (key === "tags" && Array.isArray(inner))
        for (const tag of inner) {
          if (typeof tag === "string") out.add(tag);
          else if (typeof (tag as { name?: unknown } | null)?.name === "string") out.add((tag as { name: string }).name);
        }
      else walk(inner);
    }
  };
  walk(value);
  return out;
}

// The use of every tag of the workspace, by id. Not the reader's rights but
// all there is: only for those who manage the tags.
export async function tagUsage(workspaceId: string, tags?: PageTag[]): Promise<Map<string, TagUsage>> {
  const list = tags ?? (await workspaceTags(workspaceId));
  const usage = new Map(list.map((t) => [t.id, { pages: 0, records: 0, elsewhere: 0, below: 0 }]));
  if (!list.length) return usage;
  const byName = new Map<string, PageTag[]>();
  for (const t of list) byName.set(foldName(t.name), [...(byName.get(foldName(t.name)) ?? []), t]);

  for (const row of await all<{ tag_id: string; n: number }>(
    "SELECT l.tag_id,COUNT(*) n FROM page_tag_links l JOIN page_tags t ON t.id=l.tag_id WHERE t.workspace_id=? GROUP BY l.tag_id",
    workspaceId,
  )) {
    const entry = usage.get(row.tag_id);
    if (entry) entry.pages = Number(row.n);
  }

  // One place that names tags: each of them once.
  const place = (named: Iterable<string>) => {
    const ids = new Set<string>();
    for (const value of named) {
      if (usage.has(value)) ids.add(value);
      else for (const t of byName.get(foldName(cleanTagName(value))) ?? []) ids.add(t.id);
    }
    for (const id of ids) usage.get(id)!.elsewhere++;
  };

  const databases = (await all<{ page_id: string; space_id: string; fields: string; views: string; settings: string | null }>(
    "SELECT d.page_id,p.space_id,d.fields,d.views,d.settings FROM databases d JOIN pages p ON p.id=d.page_id WHERE p.workspace_id=?",
    workspaceId,
  )).map((d) => ({ ...d, list: (parsed(d.fields) ?? []) as Field[] }));
  const fields = new Set(databases.flatMap((d) => d.list.filter(isTagField).map((f) => f.id)));
  for (const d of databases) {
    const own = d.list.filter(isTagField).map((f) => f.id);
    // The options of a tag-backed property are all tags there are; the rest
    // (a relation's picker filter) may name some.
    place(namedIn(d.list.filter((f) => !isTagField(f)), fields));
    for (const view of (parsed(d.views) ?? []) as unknown[]) place(namedIn(view, fields));
    place(namedIn(parsed(d.settings), fields));
    if (!own.length) continue;
    for (const row of await all<{ cells: string }>("SELECT cells FROM rows WHERE page_id=?", d.page_id)) {
      const cells = (parsed(row.cells) ?? {}) as Record<string, unknown>;
      const ids = new Set<string>();
      for (const fieldId of own) {
        const value = cells[fieldId];
        if (!Array.isArray(value)) continue;
        for (const v of value)
          if (typeof v === "string") for (const t of byName.get(foldName(v)) ?? []) if (!t.spaceId || t.spaceId === d.space_id) ids.add(t.id);
      }
      for (const id of ids) usage.get(id)!.records++;
    }
    for (const trashed of await all<{ payload: string }>("SELECT payload FROM row_trash WHERE page_id=?", d.page_id)) {
      const payload = parsed(trashed.payload) as { row?: { cells?: unknown } } | null;
      const cells = payload?.row?.cells;
      place(namedIn([typeof cells === "string" ? parsed(cells) : cells, payload], fields));
    }
  }

  const html = (column: string) => `(${MARKERS.map((m) => `${sql.instr(column, `'${m}'`)}>0`).join(" OR ")})`;
  const texts = [
    `SELECT d.html FROM documents d JOIN pages p ON p.id=d.page_id WHERE p.workspace_id=? AND ${html("d.html")}`,
    `SELECT d.html FROM row_documents d JOIN rows r ON r.id=d.row_id JOIN pages p ON p.id=r.page_id WHERE p.workspace_id=? AND ${html("d.html")}`,
    // Records in the trash of databases without tag-backed properties (the
    // others above).
    `SELECT t.payload html FROM row_trash t JOIN pages p ON p.id=t.page_id WHERE p.workspace_id=? AND ${html("t.payload")}`,
    `SELECT j.html FROM journal_templates j JOIN pages p ON p.id=j.journal_id WHERE p.workspace_id=? AND ${html("j.html")}`,
  ];
  for (const statement of texts)
    for (const row of await all<{ html: string }>(statement, workspaceId)) place(namedIn(row.html.startsWith("{") ? parsed(row.html) : row.html, fields));
  for (const t of await all<{ cells: string; html: string }>(
    "SELECT t.cells,t.html FROM row_templates t JOIN pages p ON p.id=t.page_id WHERE p.workspace_id=?",
    workspaceId,
  ))
    place(namedIn([parsed(t.cells), t.html], fields));
  for (const c of await all<{ query: string }>("SELECT query FROM collections WHERE workspace_id=?", workspaceId)) place(namedIn({ query: c.query }, fields));
  for (const f of await all<{ filter_group: string }>(
    "SELECT v.filter_group FROM view_personal_filters v JOIN pages p ON p.id=v.page_id WHERE p.workspace_id=?",
    workspaceId,
  ))
    place(namedIn(parsed(f.filter_group), fields));
  for (const d of await all<{ tiles: string }>("SELECT d.tiles FROM dashboards d JOIN pages p ON p.id=d.page_id WHERE p.workspace_id=?", workspaceId))
    place(namedIn(parsed(d.tiles), fields));
  // A template stores names; its database's properties are its own.
  for (const t of await all<{ payload: string }>("SELECT payload FROM templates WHERE workspace_id=?", workspaceId)) {
    const payload = parsed(t.payload) as { database?: { fields?: Field[] } } | null;
    const own = (payload?.database?.fields ?? []).filter(isTagField).map((f) => f.id);
    const value = own.length ? { ...payload, database: { ...payload!.database, fields: payload!.database!.fields!.filter((f) => !isTagField(f)) } } : payload;
    place(namedIn(value, own.length ? new Set([...fields, ...own]) : fields));
  }
  // Workflows: the draft and the version that runs.
  for (const w of await all<{ state: Uint8Array | null; graph: string | null }>(
    `SELECT d.state,v.graph FROM workflows w LEFT JOIN workflow_drafts d ON d.page_id=w.page_id LEFT JOIN workflow_versions v ON v.id=w.active_version_id WHERE w.workspace_id=?`,
    workspaceId,
  )) {
    const doc = new Y.Doc();
    try {
      if (w.state) Y.applyUpdate(doc, w.state);
      place(namedIn([w.state ? draftGraph(doc) : null, parsed(w.graph)], fields));
    } finally {
      doc.destroy();
    }
  }

  // A tag above a used one (#1045) holds its branch together.
  const credits = tagCredits(list);
  for (const t of list) {
    const u = usage.get(t.id)!;
    if (u.pages || u.records || u.elsewhere) for (const id of credits.get(t.id) ?? []) if (id !== t.id) usage.get(id)!.below++;
  }
  return usage;
}
