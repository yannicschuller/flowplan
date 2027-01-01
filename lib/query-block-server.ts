// The query block's results (#808, lib/query-block.ts), always worked out
// here for the person reading the page – never stored, never shared
// between readers:
//
// - pages and records: the collection's or the filter's query through the
//   search language's evaluation (lib/collections.ts evaluateQuery), which
//   keeps to the reader's rights (readable pages and spaces, no private
//   records of others, no hidden properties, no PIN-locked journals,
//   nothing in the trash, no end-to-end encrypted spaces). Archived pages
//   (#806) stay out. A collection the reader cannot see shows nothing.
// - tasks: the tasks written in documents (doc_tasks, as "Meine Aufgaben"
//   reads them – but anyone's, filtered by assignee) on pages the reader may
//   read, and the records of task databases (lib/cross-records.ts, which
//   checks pages, private records and hidden properties itself).
//
// Caps: at most QUERY_EVAL_MAX matches are sorted and grouped, at most
// QUERY_BLOCK_MAX sent. `memo` keeps the results of one request (an export
// with the same block twice evaluates it once).
import { z } from "zod";
import { HttpError } from "./auth";
import { all, sql } from "./db";
import { isGuest, pageRole, requirePage, workspaceRoles } from "./permissions";
import { evaluateQuery, getCollection, listCollections } from "./collections";
import { crossRecords } from "./cross-records";
import { journalLocked } from "./journal-extras";
import { hiddenRowIds } from "./row-access";
import { workspaceTags, workspaceTaxonomy } from "./page-properties-server";
import { foldName } from "./page-properties";
import { tagIdsWithinName } from "./tag-paths";
import { addDays, ISO_DAY, inDueRange, type DueRange } from "./due-range";
import { compareTasks, dueGroup } from "./task-order";
import { archivedPageIds } from "./page-archive";
import { taskStatusOf } from "./task-status";
import { filterAsync } from "./each-async";
import {
  QUERY_BLOCK_MAX,
  QUERY_CONFIG_MAX,
  QUERY_EVAL_MAX,
  isPropKey,
  normalizeQueryConfig,
  propName,
  queryConfigured,
  type QueryBlockConfig,
} from "./query-block";
import type { Identity, Page, Role } from "./types";

export type QueryGroup = { key: string; label: string; count: number };
export type QueryItem = {
  key: string;
  pageId: string;
  rowId?: string;
  type: string;
  title: string;
  icon: string;
  database?: string;
  space: string;
  tags: string[];
  createdAt: string | null;
  updatedAt: string | null;
  creatorName: string;
  values: Record<string, string>;
  group: string;
};
export type QueryTask = {
  key: string;
  // A task in a document (or a record's document), or a record of a task database.
  kind: "doc" | "record";
  pageId: string;
  rowId: string | null;
  // doc: its place in the document, for ticking it off (task.update).
  index: number;
  text: string;
  checked: boolean;
  due: string | null;
  assignees: { id: string; name: string }[];
  // The page (or database) it is on.
  where: string;
  icon: string;
  space: string;
  priority: number | null;
  // The reader may tick it off.
  editable: boolean;
  group: string;
};
export type QueryBlockResult =
  | {
      mode: "items";
      configured: boolean;
      // The collection was deleted or is not shared with the reader.
      missing: boolean;
      collection: { id: string; name: string } | null;
      items: QueryItem[];
      groups: QueryGroup[];
      total: number;
      // More matches than sent ("Mehr anzeigen").
      more: boolean;
      // More matches than were sorted (QUERY_EVAL_MAX).
      capped: boolean;
      encryptedLeftOut: boolean;
    }
  | { mode: "tasks"; configured: true; tasks: QueryTask[]; groups: QueryGroup[]; total: number; more: boolean; capped: boolean };

export type QueryRunOptions = { timeZone?: string; today?: string; limit?: number; memo?: Map<string, Promise<QueryBlockResult>> };

const collator = new Intl.Collator("de", { sensitivity: "base", numeric: true });
const utcToday = () => new Date().toISOString().slice(0, 10);
const chunks = <T,>(list: readonly T[], size = 500) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size));

// Orders the entries by their group (in the groups' order) and keeps the
// first `limit`; the groups count all entries.
function grouped<T extends { group: string }>(list: T[], order: (a: string, b: string) => number, label: (key: string) => string, limit: number) {
  const counts = new Map<string, number>();
  for (const entry of list) counts.set(entry.group, (counts.get(entry.group) ?? 0) + 1);
  const keys = [...counts.keys()].sort(order);
  const rank = new Map(keys.map((k, i) => [k, i]));
  const sorted = list.map((entry, i) => ({ entry, i })).sort((a, b) => rank.get(a.entry.group)! - rank.get(b.entry.group)! || a.i - b.i);
  return {
    entries: sorted.slice(0, limit).map((x) => x.entry),
    groups: keys.map((key) => ({ key, label: label(key), count: counts.get(key)! })),
  };
}
// Group keys: "" (none) last, otherwise by name or, for dates, newest first.
const byName = (a: string, b: string) => (!a ? 1 : !b ? -1 : collator.compare(a, b));

export async function runQueryBlock(user: Identity, hostPageId: string, rawConfig: unknown, options: QueryRunOptions = {}): Promise<QueryBlockResult> {
  const host = await requirePage(user, hostPageId);
  const config = normalizeQueryConfig(rawConfig);
  const limit = Math.max(1, Math.min(QUERY_BLOCK_MAX, Math.floor(options.limit ?? config.limit) || config.limit));
  const today = options.today && ISO_DAY.test(options.today) ? options.today : utcToday();
  const key = `${user.id}\u0000${host.id}\u0000${JSON.stringify(config)}\u0000${limit}\u0000${today}\u0000${options.timeZone ?? ""}`;
  const cached = options.memo?.get(key);
  if (cached) return await cached;
  const running = config.mode === "tasks" ? runTasks(user, host, config, limit, today, options.timeZone) : runItems(user, host, config, limit, options.timeZone);
  options.memo?.set(key, running);
  return await running;
}

// ---- Pages and records ----

async function runItems(user: Identity, host: Page, config: QueryBlockConfig, limit: number, timeZone?: string): Promise<QueryBlockResult> {
  const empty = { mode: "items" as const, configured: queryConfigured(config), missing: false, collection: null, items: [], groups: [], total: 0, more: false, capped: false, encryptedLeftOut: false };
  if (!empty.configured) return empty;
  let query = config.query;
  let collection: { id: string; name: string } | null = null;
  if (config.source === "collection") {
    try {
      const found = await getCollection(user, config.collection);
      collection = { id: found.id, name: found.name };
      query = found.query;
    } catch (error) {
      if (error instanceof HttpError) return { ...empty, missing: true };
      throw error;
    }
  }
  const wid = host.workspace_id;
  const values = [
    ...new Set(
      [...config.columns, config.sort, config.group].filter(isPropKey).map(propName),
    ),
  ];
  const result = await evaluateQuery(user, wid, query, { timeZone, limit: QUERY_EVAL_MAX, excludeArchived: true, values });
  const tags = new Map((await workspaceTags(wid)).map((t) => [t.id, t.name]));
  const spaces = new Map((await all<{ id: string; name: string }>("SELECT id,name FROM spaces WHERE workspace_id=?", wid)).map((s) => [s.id, s.name]));
  const month = (value: string | null) => (value ? value.slice(0, 7) : "");
  const groupOf = (item: Omit<QueryItem, "group">) => {
    if (config.group === "tag") return item.tags[0] ?? "";
    if (config.group === "space") return item.space;
    if (config.group === "type") return item.type;
    if (config.group === "updated") return month(item.updatedAt);
    if (config.group === "created") return month(item.createdAt);
    if (isPropKey(config.group)) return item.values[propName(config.group)] ?? "";
    return "";
  };
  // A property's group is named as its cells are.
  const groupNames = new Map<string, string>();
  const shownOf = new Map<string, Record<string, string>>();
  const items: QueryItem[] = result.items.map((i) => {
    const item = {
      key: i.rowId ? `${i.pageId}:${i.rowId}` : i.pageId,
      pageId: i.pageId,
      ...(i.rowId ? { rowId: i.rowId } : {}),
      type: i.type,
      title: i.title,
      icon: i.icon,
      ...(i.database !== undefined ? { database: i.database } : {}),
      space: spaces.get(i.spaceId) ?? "",
      tags: i.tags.map((id) => tags.get(id)).filter((name): name is string => !!name),
      createdAt: i.createdAt,
      updatedAt: i.updatedAt,
      creatorName: i.creatorName,
      values: i.values ?? {},
    };
    const group = groupOf(item);
    if (isPropKey(config.group) && group && !groupNames.has(group)) groupNames.set(group, i.shown?.[propName(config.group)] || group);
    shownOf.set(item.key, i.shown ?? item.values);
    return { ...item, group };
  });
  // The order within (and of) the groups.
  const text = (item: QueryItem) =>
    config.sort === "title" ? item.title : config.sort === "created" ? (item.createdAt ?? "") : config.sort === "updated" ? (item.updatedAt ?? "") : (item.values[propName(config.sort)] ?? "");
  const sign = config.dir === "asc" ? 1 : -1;
  items.sort((a, b) => {
    const x = text(a),
      y = text(b);
    // Empty values last, whichever the direction.
    if (!x !== !y) return x ? -1 : 1;
    return sign * collator.compare(x, y) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  });
  const dated = config.group === "updated" || config.group === "created";
  const { entries, groups } = grouped(
    items,
    dated ? (a, b) => (!a ? 1 : !b ? -1 : b.localeCompare(a)) : config.group === "none" ? () => 0 : byName,
    (key) => groupNames.get(key) ?? key,
    limit,
  );
  return {
    mode: "items",
    configured: true,
    missing: false,
    collection,
    // Sorted and grouped by the values as stored, sent as people read them.
    items: entries.map((item) => ({ ...item, values: shownOf.get(item.key)! })),
    groups: config.group === "none" ? [] : groups,
    total: result.total,
    more: items.length > entries.length || result.total > items.length,
    capped: result.truncated,
    encryptedLeftOut: result.encryptedLeftOut,
  };
}

// ---- Tasks ----

// A page with its sub-pages (not in the trash, not archived).
async function subtree(pageId: string) {
  return new Set(
    (await all<{ id: string }>(
      `WITH RECURSIVE tree(id) AS (SELECT id FROM pages WHERE id=? UNION ALL SELECT p.id FROM pages p JOIN tree t ON p.parent_id=t.id WHERE p.deleted_at IS NULL)
       SELECT id FROM tree`,
      pageId,
    )).map((r) => r.id),
  );
}

// The conditions on tasks written in documents (doc_tasks t, pages p) as SQL.
function docTaskConditions(f: { due: DueRange | null; from?: string; to?: string; today: string; person?: string; unassigned: boolean; space: string | null; pages: (Set<string> | null)[] }) {
  const parts: string[] = [],
    params: string[] = [];
  const add = (part: string, ...values: string[]) => {
    parts.push(` AND ${part}`);
    params.push(...values);
  };
  if (f.space) add("p.space_id=?", f.space);
  for (const pages of f.pages) if (pages) add(`t.page_id IN ${sql.jsonValues()}`, JSON.stringify([...pages]));
  if (f.unassigned) add("t.assignee IS NULL");
  // One row per person: those of the others come along.
  if (f.person) add("EXISTS (SELECT 1 FROM doc_tasks a WHERE a.page_id=t.page_id AND a.row_id=t.row_id AND a.idx=t.idx AND a.assignee=?)", f.person);
  if (f.due === "undated") add("t.due IS NULL");
  else if (f.due === "overdue") add("t.due<? AND t.checked=0", f.today);
  else if (f.due === "today") add("(t.due=? OR (t.due<? AND t.checked=0))", f.today, f.today);
  else if (f.due === "week") add("(t.due BETWEEN ? AND ? OR (t.due<? AND t.checked=0))", f.today, addDays(f.today, 7), f.today);
  else if (f.due !== "any") add("t.due IS NOT NULL");
  if (!f.due && f.from) add("t.due>=?", f.from);
  if (!f.due && f.to) add("t.due<=?", f.to);
  return { sql: parts.join(""), params };
}

async function runTasks(user: Identity, host: Page, config: QueryBlockConfig, limit: number, today: string, zone?: string): Promise<QueryBlockResult> {
  const f = config.tasks;
  const wid = host.workspace_id;
  // Where: the whole workspace, this page, a space or a page (with sub-pages).
  let scopePages: Set<string> | null = null;
  let scopeSpace: string | null = null;
  if (f.scope === "this") scopePages = await subtree(host.id);
  else if (f.scope === "page" && f.scopeId) {
    try {
      const page = await requirePage(user, f.scopeId);
      scopePages = page.workspace_id === wid ? await subtree(page.id) : new Set();
    } catch {
      scopePages = new Set();
    }
  } else if (f.scope === "space" && f.scopeId) scopeSpace = f.scopeId;
  // Tagged: the page the task is on (a record: its database) carries the
  // tag or one below it (a path, #1045).
  let tagged: Set<string> | null = null;
  if (f.tag) {
    const ids = tagIdsWithinName(await workspaceTags(wid), foldName(f.tag));
    tagged = new Set();
    for (const part of chunks(ids))
      for (const link of await all<{ page_id: string }>(`SELECT page_id FROM page_tag_links WHERE tag_id IN (${part.map(() => "?").join(",")})`, ...part)) tagged.add(link.page_id);
  }
  const range = f.due === "range" ? null : (f.due as DueRange);
  const dueOk = (due: string | null, done: boolean) =>
    range ? inDueRange(due, done, range, today) : !!due && (!f.from || due >= f.from) && (!f.to || due <= f.to);
  const statusOk = (done: boolean) => f.status === "all" || (f.status === "done") === done;
  const person = f.assignee === "any" || f.assignee === "none" ? undefined : f.assignee === "me" ? user.id : f.assignee;
  const assigneeOk = (people: string[]) => (f.assignee === "none" ? !people.length : !person || people.includes(person));
  const placeOk = (pageId: string, spaceId: string) => (!scopePages || scopePages.has(pageId)) && (!scopeSpace || scopeSpace === spaceId) && (!tagged || tagged.has(pageId));
  const priorityOk = (rank: number | null) =>
    f.priority === "any" || (rank !== null && (f.priority === "high" ? rank <= 1 : f.priority === "medium" ? rank === 2 : rank >= 3));
  // The reader's role per page (the roles of the workspace at once, #383).
  await workspaceRoles(user, wid);
  const roles = new Map<string, Role | null>();
  const pages = new Map<string, Page>();
  const roleOf = async (page: Page) => {
    if (!roles.has(page.id)) {
      const role = await pageRole(user, page);
      roles.set(page.id, role && !(await journalLocked(user, page)) ? role : null);
    }
    return roles.get(page.id) ?? null;
  };
  const spaces = new Map((await all<{ id: string; name: string }>("SELECT id,name FROM spaces WHERE workspace_id=?", wid)).map((s) => [s.id, s.name]));
  const found: Omit<QueryTask, "group" | "assignees">[] = [];
  const people = new Map<string, string[]>();
  let capped = false;
  // Tasks written in documents and records' documents.
  if (f.sources !== "databases" && f.priority === "any") {
    // Everything the block asks for before the limit; what stays for the
    // code below are the rights.
    const asked = docTaskConditions({ due: range, from: f.from, to: f.to, today, person, unassigned: f.assignee === "none", space: scopeSpace, pages: [scopePages, tagged] });
    const rows = await all<{ page_id: string; row_id: string; idx: number; text: string; checked: number; status: string | null; assignee: string | null; due: string | null }>(
      `SELECT t.page_id,t.row_id,t.idx,t.text,t.checked,t.status,t.assignee,t.due FROM doc_tasks t JOIN pages p ON p.id=t.page_id
       WHERE t.workspace_id=? AND p.deleted_at IS NULL AND p.archived_at IS NULL
         AND (t.row_id='' OR EXISTS (SELECT 1 FROM rows r WHERE r.id=t.row_id AND r.page_id=t.page_id))
         ${f.status === "open" ? "AND t.checked=0" : f.status === "done" ? "AND t.checked=1" : ""}${asked.sql}
       ORDER BY t.page_id,t.row_id,t.idx LIMIT 20000`,
      wid,
      ...asked.params,
    );
    if (rows.length >= 20000) capped = true;
    // One entry per task, with everyone it is given to.
    const tasks = new Map<string, (typeof rows)[number] & { people: string[] }>();
    for (const row of rows) {
      const key = `${row.page_id}:${row.row_id}:${row.idx}`;
      const task = tasks.get(key) ?? tasks.set(key, { ...row, people: [] }).get(key)!;
      if (row.assignee && !task.people.includes(row.assignee)) task.people.push(row.assignee);
    }
    const ids = [...new Set(rows.map((r) => r.page_id))];
    for (const part of chunks(ids)) for (const page of await all<Page>(`SELECT * FROM pages WHERE id IN (${part.map(() => "?").join(",")})`, ...part)) pages.set(page.id, page);
    const hidden = new Map<string, Set<string>>();
    for (const [key, task] of tasks) {
      const done = !!Number(task.checked);
      if (!statusOk(done) || !dueOk(task.due, done) || !assigneeOk(task.people)) continue;
      const page = pages.get(task.page_id);
      if (!page || !placeOk(page.id, page.space_id)) continue;
      const role = await roleOf(page);
      if (!role) continue;
      if (task.row_id) {
        if (!hidden.has(page.id)) hidden.set(page.id, await hiddenRowIds(user, page));
        if (hidden.get(page.id)!.has(task.row_id)) continue;
      }
      people.set(key, task.people);
      found.push({
        key,
        kind: "doc",
        pageId: page.id,
        rowId: task.row_id || null,
        index: Number(task.idx),
        text: task.text,
        checked: done,
        due: task.due,
        where: page.title,
        icon: page.icon,
        space: spaces.get(page.space_id) ?? "",
        priority: null,
        editable: role !== "viewer" && !page.locked && (!!task.row_id || page.kind === "document" || page.kind === "journal") && taskStatusOf({ checked: done, status: task.status }) !== "cancelled",
      });
    }
  }
  // Records of task databases.
  if (f.sources !== "documents") {
    const archived = await archivedPageIds(wid);
    // Given to nobody: also to someone whose account is gone.
    const accounts = f.assignee === "none" ? new Set((await all<{ id: string }>("SELECT id FROM users")).map((u) => u.id)) : null;
    // All of the block's conditions before the limit.
    const records = await crossRecords(user, wid, { mine: false, open: f.status === "open", due: range ?? "any", tasks: true, today, zone }, 1000, {
      only: {
        page: (page) => !archived.has(page.id) && placeOk(page.id, page.space_id),
        record: (r) => statusOk(r.done) && dueOk(r.due, r.done) && assigneeOk(accounts ? r.people.filter((p) => accounts.has(p)) : r.people) && priorityOk(r.priority),
        assignee: person,
        dated: !range,
        ...(!range && f.to ? { until: f.to } : {}),
      },
    });
    if (records.limited) capped = true;
    const databases = new Map<string, Page>();
    for (const part of chunks([...new Set(records.records.map((r) => r.pageId))]))
      for (const page of await all<Page>(`SELECT * FROM pages WHERE id IN (${part.map(() => "?").join(",")})`, ...part)) databases.set(page.id, page);
    for (const r of records.records) {
      const ids = r.people.map((p) => p.id);
      const page = databases.get(r.pageId);
      const role = page ? await roleOf(page) : null;
      if (!page || !role) continue;
      const key = `${r.pageId}:${r.rowId}`;
      people.set(key, ids);
      found.push({
        key,
        kind: "record",
        pageId: r.pageId,
        rowId: r.rowId,
        index: 0,
        text: [r.key, r.title].filter(Boolean).join(" ") || "",
        checked: r.done,
        due: r.due,
        where: r.database,
        icon: r.rowIcon || r.icon,
        space: spaces.get(r.spaceId) ?? "",
        priority: r.priority,
        editable: role !== "viewer" && !page.locked && r.tracked,
      });
    }
  }
  // The names of everyone the tasks are given to.
  const names = new Map<string, string>();
  const everyone = [...new Set([...people.values()].flat())];
  for (const part of chunks(everyone)) for (const u of await all<{ id: string; name: string }>(`SELECT id,name FROM users WHERE id IN (${part.map(() => "?").join(",")})`, ...part)) names.set(u.id, u.name);
  const tasks: QueryTask[] = found.map((task) => {
    const assignees = (people.get(task.key) ?? []).filter((id) => names.has(id)).map((id) => ({ id, name: names.get(id)! }));
    const group =
      config.group === "due"
        ? (["overdue", "today", "upcoming", "none"] as const)[task.checked && task.due && task.due < today ? 2 : dueGroup(task.due, today)]
        : config.group === "page"
          ? task.where
          : config.group === "space"
            ? task.space
            : config.group === "assignee"
              ? (assignees[0]?.name ?? "")
              : "";
    return { ...task, assignees, group };
  });
  const byDue = compareTasks(today);
  tasks.sort((a, b) => {
    const order =
      config.sort === "page"
        ? collator.compare(a.where, b.where) || a.pageId.localeCompare(b.pageId) || (a.rowId ?? "").localeCompare(b.rowId ?? "") || a.index - b.index
        : byDue({ ...a, page: a.where }, { ...b, page: b.where });
    return config.dir === "desc" ? -order : order;
  });
  const dueOrder = ["overdue", "today", "upcoming", "none"];
  const { entries, groups } = grouped(
    tasks,
    config.group === "due" ? (a, b) => dueOrder.indexOf(a) - dueOrder.indexOf(b) : config.group === "none" ? () => 0 : byName,
    (key) => key,
    limit,
  );
  return { mode: "tasks", configured: true, tasks: entries, groups: config.group === "none" ? [] : groups, total: tasks.length, more: tasks.length > entries.length, capped };
}

// ---- The block's settings ----

// What the settings offer the reader: their collections, the spaces and
// pages they may read, the tags and properties they see, the members.
export async function queryBlockOptions(user: Identity, hostPageId: string) {
  const host = await requirePage(user, hostPageId);
  const wid = host.workspace_id;
  await workspaceRoles(user, wid);
  const readable = await filterAsync(
    await all<Page>("SELECT * FROM pages WHERE workspace_id=? AND deleted_at IS NULL AND archived_at IS NULL AND COALESCE(synced,0)=0 AND template_draft IS NULL", wid),
    async (p) => !!(await pageRole(user, p)),
  );
  const taxonomy = await workspaceTaxonomy(user, wid, readable);
  const spaceIds = new Set(readable.map((p) => p.space_id));
  const guest = await isGuest(user, wid);
  const members = guest
    ? [{ id: user.id, name: user.name }]
    : await all<{ id: string; name: string }>("SELECT u.id,u.name FROM users u JOIN members m ON m.user_id=u.id WHERE m.workspace_id=? ORDER BY lower(u.name)", wid);
  return {
    workspaceId: wid,
    user: { id: user.id, name: user.name },
    guest,
    collections: (await listCollections(user, wid)).map((c) => ({ id: c.id, name: c.name, icon: c.icon })),
    spaces: (await all<{ id: string; name: string }>("SELECT id,name FROM spaces WHERE workspace_id=? AND deleted_at IS NULL ORDER BY lower(name)", wid)).filter((s) => spaceIds.has(s.id)),
    pages: readable
      .filter((p) => !p.journal_date)
      .map((p) => ({ id: p.id, title: p.title, icon: p.icon }))
      .sort((a, b) => collator.compare(a.title, b.title))
      .slice(0, 1000),
    taxonomy: { tags: taxonomy.tags, properties: taxonomy.properties },
    members,
  };
}

// GET /api/query-block: the parameters as the route reads them.
export const queryBlockParams = z.object({
  page: z.uuid(),
  config: z.string().max(QUERY_CONFIG_MAX * 2).default(""),
  tz: z.string().max(64).optional(),
  today: z.string().regex(ISO_DAY).optional(),
  limit: z.coerce.number().int().min(1).max(QUERY_BLOCK_MAX).optional(),
});
