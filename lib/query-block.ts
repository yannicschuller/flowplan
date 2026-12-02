// The query block (#808): live results of a collection or a filter inside a
// document – pages and records as a list, a table or cards, or tasks from
// documents and task databases ("Aufgaben-Abfrage"). Declarative only: the
// block stores this configuration as JSON (data-query-block, with a
// version), never code. The results are worked out on the server for
// whoever reads the page (lib/query-block-server.ts), with their own rights.
//
// This module is shared by the server (sanitizer, evaluation) and the
// browser (the block's settings): no dependencies.

export const QUERY_BLOCK_VERSION = 1;
// What one page of the block shows; "Mehr anzeigen" adds another one, up
// to QUERY_BLOCK_MAX results in all.
export const QUERY_LIMITS = [10, 25, 50] as const;
export const QUERY_BLOCK_MAX = 200;
// How many matches are sorted and grouped at most (the rest is "more").
export const QUERY_EVAL_MAX = 2000;
export const QUERY_TEXT_MAX = 1000;
export const QUERY_COLUMNS_MAX = 8;
// The stored JSON is cut off here (the sanitizer drops longer ones).
export const QUERY_CONFIG_MAX = 4000;

export const QUERY_DISPLAYS = ["list", "table", "cards"] as const;
// Built-in columns of the table and cards; properties as "prop:<name>".
export const QUERY_BUILTIN_COLUMNS = ["type", "space", "tags", "updated", "created", "creator"] as const;
export const QUERY_ITEM_SORTS = ["updated", "created", "title"] as const;
export const QUERY_ITEM_GROUPS = ["none", "tag", "space", "type", "updated", "created"] as const;
export const QUERY_TASK_SORTS = ["due", "page"] as const;
export const QUERY_TASK_GROUPS = ["none", "due", "page", "space", "assignee"] as const;
export const QUERY_TASK_STATUS = ["open", "done", "all"] as const;
export const QUERY_TASK_DUE = ["any", "overdue", "today", "week", "dated", "undated", "range"] as const;
export const QUERY_TASK_SCOPES = ["workspace", "this", "space", "page"] as const;
export const QUERY_TASK_PRIORITIES = ["any", "high", "medium", "low"] as const;
export const QUERY_TASK_SOURCES = ["all", "documents", "databases"] as const;

export type QueryDisplay = (typeof QUERY_DISPLAYS)[number];
export type QueryTaskFilter = {
  status: (typeof QUERY_TASK_STATUS)[number];
  due: (typeof QUERY_TASK_DUE)[number];
  // "range": the days from–to (ISO, both included; one may be empty).
  from: string;
  to: string;
  // A tag of the page the task is on ("" any).
  tag: string;
  // "any", "me", "none" (nobody) or a person's id.
  assignee: string;
  // "this": the page with the block and its sub-pages; "space"/"page":
  // the one in scopeId (a page with its sub-pages).
  scope: (typeof QUERY_TASK_SCOPES)[number];
  scopeId: string;
  // Only records of a database with a priority (lib/task-order.ts) have one.
  priority: (typeof QUERY_TASK_PRIORITIES)[number];
  sources: (typeof QUERY_TASK_SOURCES)[number];
};
export type QueryBlockConfig = {
  v: number;
  mode: "items" | "tasks";
  // A heading above the results ("" the default one).
  title: string;
  // items: a saved collection, or a query in the search language.
  source: "filter" | "collection";
  collection: string;
  query: string;
  display: QueryDisplay;
  // The table's columns and the cards' details: built-in ones or "prop:<name>".
  columns: string[];
  // items: updated, created, title or "prop:<name>"; tasks: due or page.
  sort: string;
  dir: "asc" | "desc";
  // items: none, tag, space, type, updated, created or "prop:<name>";
  // tasks: none, due, page, space or assignee.
  group: string;
  limit: (typeof QUERY_LIMITS)[number];
  tasks: QueryTaskFilter;
};

export const DEFAULT_TASK_FILTER: QueryTaskFilter = {
  status: "open",
  due: "any",
  from: "",
  to: "",
  tag: "",
  assignee: "me",
  scope: "workspace",
  scopeId: "",
  priority: "any",
  sources: "all",
};
export function defaultQueryConfig(mode: "items" | "tasks" = "items"): QueryBlockConfig {
  return {
    v: QUERY_BLOCK_VERSION,
    mode,
    title: "",
    source: "filter",
    collection: "",
    query: "",
    display: "list",
    columns: mode === "items" ? ["updated"] : [],
    sort: mode === "items" ? "updated" : "due",
    dir: mode === "items" ? "desc" : "asc",
    group: "none",
    limit: 10,
    tasks: { ...DEFAULT_TASK_FILTER },
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const oneOf = <T extends string>(list: readonly T[], value: unknown, fallback: T): T => (list.includes(value as T) ? (value as T) : fallback);
// Plain text on one line, without control characters, within a length.
const line = (value: unknown, max: number) =>
  typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";
// A property column, sort or group: "prop:<name>".
const propKey = (value: unknown) => {
  if (typeof value !== "string" || !value.startsWith("prop:")) return null;
  const name = line(value.slice(5), 120);
  return name ? `prop:${name}` : null;
};
export const isPropKey = (key: string) => key.startsWith("prop:");
export const propName = (key: string) => key.slice(5);

// Any stored or sent value as a valid configuration: unknown fields are
// dropped, wrong values become the defaults. Never throws.
export function normalizeQueryConfig(raw: unknown): QueryBlockConfig {
  let data: unknown = raw;
  if (typeof raw === "string") {
    try {
      data = raw.length <= QUERY_CONFIG_MAX * 2 ? JSON.parse(raw) : null;
    } catch {
      data = null;
    }
  }
  const input = isObject(data) ? data : {};
  const mode = input.mode === "tasks" ? "tasks" : "items";
  const base = defaultQueryConfig(mode);
  const t = isObject(input.tasks) ? input.tasks : {};
  const columns = Array.isArray(input.columns)
    ? [...new Set(input.columns.map((c) => ((QUERY_BUILTIN_COLUMNS as readonly unknown[]).includes(c) ? (c as string) : propKey(c))).filter((c): c is string => !!c))].slice(0, QUERY_COLUMNS_MAX)
    : base.columns;
  const sortable = mode === "items" ? (QUERY_ITEM_SORTS as readonly string[]) : (QUERY_TASK_SORTS as readonly string[]);
  const groupable = mode === "items" ? (QUERY_ITEM_GROUPS as readonly string[]) : (QUERY_TASK_GROUPS as readonly string[]);
  const sort = sortable.includes(input.sort as string) ? (input.sort as string) : (mode === "items" && propKey(input.sort)) || base.sort;
  const group = groupable.includes(input.group as string) ? (input.group as string) : (mode === "items" && propKey(input.group)) || base.group;
  const assignee = typeof t.assignee === "string" && (["any", "me", "none"].includes(t.assignee) || UUID.test(t.assignee)) ? t.assignee.toLowerCase() : DEFAULT_TASK_FILTER.assignee;
  const scope = oneOf(QUERY_TASK_SCOPES, t.scope, "workspace");
  const scopeId = (scope === "space" || scope === "page") && typeof t.scopeId === "string" && UUID.test(t.scopeId) ? t.scopeId.toLowerCase() : "";
  return {
    v: QUERY_BLOCK_VERSION,
    mode,
    title: line(input.title, 120),
    source: input.source === "collection" ? "collection" : "filter",
    collection: typeof input.collection === "string" && UUID.test(input.collection) ? input.collection.toLowerCase() : "",
    query: typeof input.query === "string" ? input.query.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, QUERY_TEXT_MAX) : "",
    display: oneOf(QUERY_DISPLAYS, input.display, "list"),
    columns,
    sort,
    dir: input.dir === "asc" || input.dir === "desc" ? input.dir : base.dir,
    group,
    limit: (QUERY_LIMITS as readonly unknown[]).includes(input.limit) ? (input.limit as QueryBlockConfig["limit"]) : 10,
    tasks: {
      status: oneOf(QUERY_TASK_STATUS, t.status, "open"),
      due: oneOf(QUERY_TASK_DUE, t.due, "any"),
      from: typeof t.from === "string" && ISO_DAY.test(t.from) ? t.from : "",
      to: typeof t.to === "string" && ISO_DAY.test(t.to) ? t.to : "",
      tag: line(t.tag, 200),
      assignee,
      // A space or page not chosen yet: the whole workspace until it is (lib/query-block-server.ts).
      scope,
      scopeId,
      priority: oneOf(QUERY_TASK_PRIORITIES, t.priority, "any"),
      sources: oneOf(QUERY_TASK_SOURCES, t.sources, "all"),
    },
  };
}
// The configuration as stored in the document: always complete (every
// reader and export sees the same), within QUERY_CONFIG_MAX.
export function serializeQueryConfig(config: QueryBlockConfig): string {
  const clean = normalizeQueryConfig(config);
  let text = JSON.stringify(clean);
  if (text.length > QUERY_CONFIG_MAX) text = JSON.stringify({ ...clean, query: clean.query.slice(0, Math.max(0, clean.query.length - (text.length - QUERY_CONFIG_MAX))) });
  return text;
}
// The stored attribute, cleaned (lib/document-server.ts): "" stays "" (a
// block just inserted, not set up yet).
export function cleanQueryAttribute(raw: string | null | undefined): string {
  if (!raw) return "";
  return serializeQueryConfig(normalizeQueryConfig(raw));
}
// Whether the block has something to show: a collection or a query chosen
// (tasks always have their filter).
export function queryConfigured(config: QueryBlockConfig) {
  if (config.mode === "tasks") return true;
  return config.source === "collection" ? !!config.collection : !!config.query.trim();
}
