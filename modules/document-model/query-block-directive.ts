// The query block (#808) as a directive over MCP (#920, phase 2):
//
//   ::query[Open offers]{mode=items query="type:record #offer" display=table columns="updated,prop:Status" sort=prop:Status dir=asc group=tag limit=25}
//   ::query[Mine this week]{mode=tasks status=open due=week assignee=me scope=space space=<id> group=page}
//   ::query{mode=items collection=<collection id>}
//
// Every value is checked against the lists the block's settings offer
// (modules/document-model/query-block.ts): a wrong one is refused with what is allowed, not
// silently replaced by a default as a stored configuration is. Then the
// configuration goes through the same normalizeQueryConfig and
// serializeQueryConfig as the editor's. Reading writes the stored
// configuration back the same way (mode always, the rest when it differs
// from the mode's default), so read → write keeps it.
//
// Client-safe, no database: who may see a collection, a space, a page or a
// person is checked by the MCP write path (modules/mcp/mcp-blocks.ts).
import { parseQuery } from "@/modules/shared/collection-query-parse";
import {
  DEFAULT_TASK_FILTER,
  QUERY_BUILTIN_COLUMNS,
  QUERY_COLUMNS_MAX,
  QUERY_DISPLAYS,
  QUERY_ITEM_GROUPS,
  QUERY_ITEM_SORTS,
  QUERY_LIMITS,
  QUERY_TASK_DUE,
  QUERY_TASK_GROUPS,
  QUERY_TASK_PRIORITIES,
  QUERY_TASK_SCOPES,
  QUERY_TASK_SORTS,
  QUERY_TASK_SOURCES,
  QUERY_TASK_STATUS,
  QUERY_TEXT_MAX,
  defaultQueryConfig,
  normalizeQueryConfig,
  serializeQueryConfig,
  type QueryBlockConfig,
  type QueryTaskFilter,
} from "./query-block";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const COMMON = ["mode", "display", "columns", "sort", "dir", "group", "limit"];
const ITEMS = ["query", "collection"];
const TASKS = ["status", "due", "from", "to", "tag", "assignee", "scope", "space", "page", "priority", "sources"];
// The search language's errors (modules/shared/collection-query-parse.ts parseQuery).
const QUERY_ERRORS = {
  not: "NOT ohne Begriff danach",
  close: "eine Klammer wird nicht geschlossen",
  open: "eine Klammer zu viel geschlossen",
  empty: "leere Klammern",
  and: "AND ohne Begriff",
  or: "OR ohne Begriff",
};
const isQueryError = (code: string): code is keyof typeof QUERY_ERRORS => Object.hasOwn(QUERY_ERRORS, code);

type TaskInput = { [K in keyof QueryTaskFilter]: string };
type DirectiveInput = {
  v: number;
  mode: string;
  title: string;
  display?: string;
  columns?: string[];
  sort?: string;
  dir?: string;
  group?: string;
  limit?: number;
  source?: string;
  collection?: string;
  query?: string;
  tasks?: TaskInput;
};
type QueryDirective = { label: string; attrs: Record<string, string> };

// A wrong value, with what is allowed.
const wrong = (name: string, value: string, allowed: readonly string[]) =>
  `Ungültiger Wert „${value.slice(0, 80)}“ für ${name} in ::query (erlaubt: ${allowed.join(", ")}).`;
const propKey = (value: string) => (value.startsWith("prop:") && value.slice(5).trim() ? `prop:${value.slice(5).trim()}` : null);

// The block's configuration from a directive's label and attributes: the
// stored JSON ("" for a bare ::query, a block not set up yet), or the
// errors that stop it (in the order of the attributes' checks; the MCP
// write path names the first).
export function queryDirectiveConfig(label: string, attrs: Record<string, string>): { config: string } | { errors: string[] } {
  const title = label.trim();
  if (!title && !Object.keys(attrs).length) return { config: "" };
  const errors: string[] = [];
  const mode = attrs.mode ?? "items";
  if (mode !== "items" && mode !== "tasks") return { errors: [wrong("mode", mode, ["items", "tasks"])] };
  const known = [...COMMON, ...ITEMS, ...TASKS];
  for (const name of Object.keys(attrs)) {
    if (!known.includes(name)) errors.push(`Unbekanntes Attribut „${name}“ in ::query (erlaubt: ${known.join(", ")}).`);
    else if (mode === "items" && TASKS.includes(name)) errors.push(`${name}= gibt es in ::query nur mit mode=tasks.`);
    else if (mode === "tasks" && ITEMS.includes(name)) errors.push(`${name}= gibt es in ::query nur mit mode=items.`);
  }
  if (title.length > 120) errors.push("Der Titel eines ::query-Blocks hat höchstens 120 Zeichen.");
  const base = defaultQueryConfig(mode);
  const pick = <T extends string>(name: string, list: readonly T[], fallback: T, props = false): string => {
    const value = attrs[name];
    if (value === undefined) return fallback;
    if ((list as readonly string[]).includes(value)) return value;
    const prop = props ? propKey(value) : null;
    if (prop) return prop;
    errors.push(wrong(name, value, props ? [...list, "prop:<Name>"] : list));
    return fallback;
  };
  const raw: DirectiveInput = { v: base.v, mode, title };
  raw.display = pick("display", QUERY_DISPLAYS, base.display);
  if (attrs.columns !== undefined) {
    const list = attrs.columns === "none" ? [] : attrs.columns.split(",").map((c) => c.trim()).filter(Boolean);
    for (const column of list)
      if (!(QUERY_BUILTIN_COLUMNS as readonly string[]).includes(column) && !propKey(column)) errors.push(wrong("columns", column, [...QUERY_BUILTIN_COLUMNS, "prop:<Name>", "none"]));
    if (list.length > QUERY_COLUMNS_MAX) errors.push(`Höchstens ${QUERY_COLUMNS_MAX} Spalten in ::query.`);
    raw.columns = list.map((c) => propKey(c) ?? c);
  }
  raw.sort = pick("sort", mode === "items" ? QUERY_ITEM_SORTS : QUERY_TASK_SORTS, base.sort, mode === "items");
  raw.dir = pick("dir", ["asc", "desc"], base.dir);
  raw.group = pick("group", mode === "items" ? QUERY_ITEM_GROUPS : QUERY_TASK_GROUPS, base.group, mode === "items");
  if (attrs.limit !== undefined) {
    const limit = Number(attrs.limit);
    if (!(QUERY_LIMITS as readonly number[]).includes(limit)) errors.push(wrong("limit", attrs.limit, QUERY_LIMITS.map(String)));
    else raw.limit = limit;
  }
  if (mode === "items") {
    if (attrs.query !== undefined && attrs.collection !== undefined) errors.push("::query nimmt query= oder collection=, nicht beides.");
    if (attrs.collection !== undefined) {
      if (!UUID.test(attrs.collection)) errors.push(`Unbekannte Sammlung in ::query: ${attrs.collection.slice(0, 60)}`);
      raw.source = "collection";
      raw.collection = attrs.collection.toLowerCase();
    } else if (attrs.query !== undefined) {
      const query = attrs.query.trim();
      if (query.length > QUERY_TEXT_MAX) errors.push(`Die Abfrage in ::query hat höchstens ${QUERY_TEXT_MAX} Zeichen.`);
      const parsed = parseQuery(query);
      if (parsed.errors.length) errors.push(`Die Abfrage in ::query ist fehlerhaft: ${isQueryError(parsed.errors[0]) ? QUERY_ERRORS[parsed.errors[0]] : parsed.errors[0]}.`);
      raw.query = query;
    }
  } else {
    const t: TaskInput = { ...DEFAULT_TASK_FILTER };
    t.status = pick("status", QUERY_TASK_STATUS, "open");
    t.due = pick("due", QUERY_TASK_DUE, "any");
    for (const name of ["from", "to"] as const) {
      const value = attrs[name];
      if (value === undefined) continue;
      if (!ISO_DAY.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) errors.push(wrong(name, value, ["YYYY-MM-DD"]));
      else if (t.due !== "range") errors.push(`${name}= gibt es in ::query nur mit due=range.`);
      t[name] = value;
    }
    if (attrs.tag !== undefined) t.tag = attrs.tag.trim().slice(0, 200);
    if (attrs.assignee !== undefined) {
      if (!["any", "me", "none"].includes(attrs.assignee) && !UUID.test(attrs.assignee)) errors.push(wrong("assignee", attrs.assignee, ["any", "me", "none", "<person id>"]));
      t.assignee = attrs.assignee.toLowerCase();
    }
    // scope=space takes space=<id>, scope=page page=<id> (without one the
    // block shows the whole workspace until it is chosen, as in the
    // editor); either alone implies its scope.
    const scope = attrs.scope === undefined ? (attrs.space !== undefined ? "space" : attrs.page !== undefined ? "page" : "workspace") : pick("scope", QUERY_TASK_SCOPES, "workspace");
    t.scope = scope;
    if (attrs.space !== undefined && attrs.page !== undefined) errors.push("::query nimmt space= oder page=, nicht beides.");
    else if (scope === "space" || scope === "page") {
      const other = scope === "space" ? "page" : "space";
      const target = attrs[scope];
      if (attrs[other] !== undefined) errors.push(`${other}= passt nicht zu scope=${scope}.`);
      else if (target !== undefined && !UUID.test(target)) errors.push(wrong(scope, target, ["<id>"]));
      else if (target !== undefined) t.scopeId = target.toLowerCase();
    } else if (attrs.space !== undefined || attrs.page !== undefined) errors.push("space= und page= gibt es in ::query nur mit scope=space oder scope=page.");
    t.priority = pick("priority", QUERY_TASK_PRIORITIES, "any");
    t.sources = pick("sources", QUERY_TASK_SOURCES, "all");
    raw.tasks = t;
  }
  if (errors.length) return { errors };
  return { config: serializeQueryConfig(normalizeQueryConfig(raw)) };
}

// What of a configuration a block shows: the other mode's settings, which
// the editor keeps while switching back and forth, left out (two blocks
// that show the same are the same block for a round trip).
export function effectiveQueryConfig(raw: string): string {
  if (!raw) return "";
  const config = normalizeQueryConfig(raw);
  const effective: QueryBlockConfig =
    config.mode === "items"
      ? { ...config, tasks: { ...DEFAULT_TASK_FILTER } }
      : { ...config, source: "filter", collection: "", query: "", tasks: config.tasks.due === "range" ? config.tasks : { ...config.tasks, from: "", to: "" } };
  return serializeQueryConfig(effective);
}

// A stored configuration as the directive's label and attributes.
export function queryDirectiveAttributes(raw: string): QueryDirective {
  if (!raw) return { label: "", attrs: {} };
  const config = normalizeQueryConfig(raw);
  const base = defaultQueryConfig(config.mode);
  const attrs: QueryDirective["attrs"] = {};
  attrs.mode = config.mode;
  if (config.mode === "items") {
    if (config.source === "collection") attrs.collection = config.collection;
    else if (config.query) attrs.query = config.query;
  }
  if (config.display !== base.display) attrs.display = config.display;
  if (config.columns.join(",") !== base.columns.join(",")) attrs.columns = config.columns.length ? config.columns.join(",") : "none";
  if (config.sort !== base.sort) attrs.sort = config.sort;
  if (config.dir !== base.dir) attrs.dir = config.dir;
  if (config.group !== base.group) attrs.group = config.group;
  if (config.limit !== base.limit) attrs.limit = String(config.limit);
  if (config.mode === "tasks") {
    const t = config.tasks;
    // from and to only count with due=range.
    for (const name of ["status", "due", "from", "to", "tag", "assignee"] as const)
      if (t[name] !== DEFAULT_TASK_FILTER[name] && (t.due === "range" || (name !== "from" && name !== "to"))) attrs[name] = t[name];
    if (t.scope !== "workspace") attrs.scope = t.scope;
    if ((t.scope === "space" || t.scope === "page") && t.scopeId) attrs[t.scope] = t.scopeId;
    if (t.priority !== "any") attrs.priority = t.priority;
    if (t.sources !== "all") attrs.sources = t.sources;
  }
  return { label: config.title, attrs };
}
