// Database queries on the server (#383 #12): MCP query_database, dashboard
// tiles and metrics. modules/database-model/database.ts queryRows() is the definition of what a
// view shows; this module gives the same answer without loading, computing
// and sorting every record in JavaScript:
//
//   1. The simple conditions of the view's filter go into SQL (JSON1 on
//      SQLite, the json/jsonb operators on PostgreSQL) as a *superset*: SQL
//      may let a record through that the filter rejects (non-ASCII text,
//      formatted text with markup, timestamps in a time zone, numbers beyond
//      2^53, …), never the other way round. Conditions it cannot judge
//      (formulas, rollups, relative dates, …) stay true there.
//   2. Of the records SQL lets through, only the id, the position, the
//      access columns and the cells the filter and the sorts read are
//      fetched; the filter, the row access rules and the order are then
//      applied exactly as queryRows() does (same functions).
//   3. Only the requested page of records is loaded whole and computed
//      (formulas, rollups).
//
// A search text first narrows the records to those whose cells contain it
// (modules/databases/cell-search.ts, an index kept current with the records): the steps
// above then run on them alone, as without a search. A filter or a sort on
// a formula, rollup or subtask progress needs computed cells: then the
// records SQL let through are loaded whole and go through queryRows()
// itself (so does a search the index cannot answer). Without a filter,
// sorts and a saved order the page comes from SQL with LIMIT/OFFSET.
//
// tests/database-query.test.ts compares this with queryRows() for a broad
// matrix of filters, sorts and pages on SQLite and PostgreSQL.
import { isCellNumber } from "@/modules/database-model/empty-value";
import { all, sql } from "@/modules/platform/db";
import type { Param } from "@/modules/platform/db-driver/types";
import { cellLabels, computedCells, needsRelatedRows, queryRows, rowComparator, type QueryLabels } from "@/modules/database-model/database";
import { effectiveFilterGroup, filterCount, matchesFilterGroup } from "@/modules/database-model/database-filters";
import { resolveMeGroup } from "@/modules/database-model/me-filter";
import { calendarDay } from "@/modules/database-model/relative-dates";
import { isFormattedText } from "@/modules/shared/inline-markdown";
import { ticketId } from "@/modules/database-model/ticket-ids";
import { belowPattern } from "@/modules/shared/tag-paths";
import { isTagField } from "@/modules/shared/tag-field";
import { relatedData, relatedForRows } from "@/modules/database-model/related-data";
import { rowRoleResolver } from "@/modules/record-access/row-access";
import { hiddenFieldsFor, stripCells } from "@/modules/record-access/field-access";
import { pageRole } from "@/modules/workspaces/permissions";
import { recordPreviews } from "./record-previews";
import { searchCells } from "./cell-search";
import type { Field, Filter, FilterGroup, Identity, Page, Role, Row, View } from "@/modules/shared/types";

type Fragment = { sql: string; params: Param[] };
type Related = { related: Record<string, Row[]>; relatedSchemas: Record<string, Field[]> };

// Properties whose value is computed (from other records or properties):
// never judged in SQL, and a filter or sort on them needs computed cells.
const COMPUTED = new Set<Field["type"]>(["formula", "rollup", "progress"]);
// Properties whose value is a column of the record (computedCells()).
const isColumn = (type: Field["type"]) =>
  type === "created_at" || type === "updated_at" || type === "created_by" || type === "updated_by" || type === "id";
// Field ids that can be written into a JSON path literal.
const SAFE_ID = /^[A-Za-z0-9_-]{1,200}$/;
const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const ASCII = /^\p{ASCII}*$/u;

// The SQL of one database dialect for a cell: its JSON type (named as
// SQLite's json_type() names them, 'missing' for an absent key), its text,
// its number, its list items.
type Cell = {
  type: string;
  text: string;
  num: string;
  // EXISTS over the items of a list cell (only evaluated for arrays).
  anyItem(where: (type: string, text: string) => string): string;
};
type Dialect = {
  cell(id: string): Cell;
  ascii(x: string): string;
  lower(x: string): string;
  has(x: string, param: string): string;
  // A carriage return as an SQL expression.
  cr: string;
  blankText(x: string): string;
  isDate(x: string): string;
  // The JSON text of a cell, for the second step.
  extract(id: string): string;
  // The FROM clause: the table as `r`, with `r.j` the parsed cells on
  // PostgreSQL; `inner` more conditions on the records (on `id`).
  from(inner?: string): string;
  // An OFFSET without a LIMIT needs this before it.
  noLimit: string;
};
const WHITESPACE_SQLITE = "' '||char(9,10,11,12,13)",
  WHITESPACE_PG = "' '||chr(9)||chr(10)||chr(11)||chr(12)||chr(13)";
const sqliteSql: Dialect = {
  cell(id) {
    const path = `'$."${id}"'`;
    return {
      type: `coalesce(json_type(r.cells,${path}),'missing')`,
      text: `json_extract(r.cells,${path})`,
      num: `json_extract(r.cells,${path})`,
      anyItem: (where) => `EXISTS(SELECT 1 FROM json_each(r.cells,${path}) e WHERE ${where("e.type", "e.value")})`,
    };
  },
  ascii: (x) => `length(CAST(${x} AS BLOB))=length(${x})`,
  lower: (x) => `lower(${x})`,
  has: (x, p) => `instr(${x},${p})>0`,
  cr: "char(13)",
  blankText: (x) => `trim(${x},${WHITESPACE_SQLITE})=''`,
  isDate: (x) => `${x} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'`,
  extract: (id) => `r.cells->'$."${id}"'`,
  from: (inner = "") => `rows r WHERE r.page_id=?${inner}`,
  noLimit: " LIMIT -1",
};
const pgType = (j: string) =>
  `(CASE jsonb_typeof(${j}) WHEN 'string' THEN 'text' WHEN 'number' THEN 'real' WHEN 'boolean' THEN ${j}#>>'{}' ELSE jsonb_typeof(${j}) END)`;
const postgresSql: Dialect = {
  cell(id) {
    const j = `(r.j->'${id}')`;
    return {
      type: `coalesce(${pgType(j)},'missing')`,
      text: `(r.j->>'${id}')`,
      num: `(r.j->>'${id}')::numeric`,
      anyItem: (where) => `EXISTS(SELECT 1 FROM jsonb_array_elements(${j}) e(v) WHERE ${where(pgType("e.v"), "(e.v#>>'{}')")})`,
    };
  },
  ascii: (x) => `octet_length(${x})=length(${x})`,
  // translate(): ASCII letters only, as SQLite's lower() (lower() would
  // follow the database's locale).
  lower: (x) => `translate(${x},'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz')`,
  has: (x, p) => `strpos(${x},${p})>0`,
  cr: "chr(13)",
  blankText: (x) => `btrim(${x},${WHITESPACE_PG})=''`,
  isDate: (x) => `${x} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`,
  // json (not jsonb): the cell's own text, keys in their order.
  extract: (id) => `(r.cells::json->'${id}')::text`,
  // OFFSET 0 keeps the subquery, so the cells are parsed once per record.
  from: (inner = "") => `(SELECT rows.*,rows.cells::jsonb AS j FROM rows WHERE page_id=?${inner} OFFSET 0) r WHERE 1=1`,
  noLimit: "",
};
const dialect = () => (sql.name === "postgres" ? postgresSql : sqliteSql);

const FALSE: Fragment = { sql: "1=0", params: [] };
const list = (values: string[]) => `(${values.map(() => "?").join(",")})`;
// Text with none of the characters inline Markdown reads (modules/shared/inline-markdown.ts
// toPlain()): its plain text is itself.
function plainMarkdown(d: Dialect, x: string) {
  return [...["\\", "*", "_", "~", "`", "["].map((c) => `'${c}'`), d.cr].map((c) => `NOT (${d.has(x, c)})`).join(" AND ");
}

// One condition as SQL that is true for every record matches() keeps (see
// the top). null: not judged here.
function condition(d: Dialect, f: Filter, field: Field, fields: Field[]): Fragment | null {
  if (COMPUTED.has(field.type) || isColumn(field.type) || !SAFE_ID.test(field.id)) return null;
  const c = d.cell(field.id);
  const T = c.type,
    V = c.text,
    N = c.num;
  const big = `(${N}>${MAX_SAFE} OR ${N}<-${MAX_SAFE})`;
  const num = `${T} IN ('integer','real')`;
  // Text SQL can compare like JavaScript: ASCII (lower() folds ASCII only)
  // and, for formatted text, without Markdown.
  const unsure = `NOT (${d.ascii(V)})${isFormattedText(field, fields) ? ` OR NOT (${plainMarkdown(d, V)})` : ""}`;
  const v = f.value.toLowerCase();
  const isDateField = field.type === "date";
  switch (f.op) {
    case "contains":
    case "starts_with":
    case "ends_with":
    case "not_contains": {
      if (!v || !ASCII.test(v)) return null;
      const n = v.length;
      const low = d.lower(V);
      const match =
        f.op === "starts_with"
          ? `substr(${low},1,${n})=?`
          : f.op === "ends_with"
            ? `(length(${V})>=${n} AND substr(${low},length(${V})-${n - 1})=?)`
            : d.has(low, "?");
      if (f.op === "not_contains")
        return { sql: `(CASE WHEN ${T}<>'text' THEN 1=1 WHEN ${unsure} THEN 1=1 ELSE NOT (${match}) END)`, params: [v] };
      return {
        sql: `(CASE WHEN ${T} IN ('missing','null') THEN 1=0 WHEN ${T}<>'text' THEN 1=1 WHEN ${unsure} THEN 1=1 ELSE ${match} END)`,
        params: [v],
      };
    }
    case "eq":
    case "neq": {
      if (!v) return null;
      const eq = f.op === "eq";
      if (isDateField) {
        const day = calendarDay(v);
        // matches(): a date property compared with something not a date
        // (lists are compared item by item before that).
        if (!Number.isFinite(day)) return { sql: `${T}='array'`, params: [] };
        const canon = v.slice(0, 10);
        return {
          sql: eq
            ? `(CASE WHEN ${T}='array' THEN 1=1 WHEN ${T}<>'text' THEN 1=0 WHEN length(${V})>10 THEN 1=1 ELSE ${V}=? END)`
            : `(CASE WHEN ${T}<>'text' THEN 1=1 WHEN length(${V})>10 THEN 1=1 ELSE ${V}<>? END)`,
          params: [canon],
        };
      }
      if (field.type === "number") {
        if (!v.trim()) return null;
        const b = Number(v);
        if (!Number.isFinite(b)) return null;
        return {
          sql: eq
            ? `(CASE WHEN ${num} THEN (${N}=? OR ${big}) WHEN ${T} IN ('missing','null') THEN 1=0 ELSE 1=1 END)`
            : `(CASE WHEN ${num} THEN (${N}<>? OR ${big}) ELSE 1=1 END)`,
          params: [b],
        };
      }
      if (!ASCII.test(v)) return null;
      return {
        sql: eq
          ? `(CASE WHEN ${T} IN ('missing','null') THEN 1=0 WHEN ${T}<>'text' THEN 1=1 WHEN ${unsure} THEN 1=1 ELSE ${d.lower(V)}=? END)`
          : `(CASE WHEN ${T}<>'text' THEN 1=1 WHEN ${unsure} THEN 1=1 ELSE ${d.lower(V)}<>? END)`,
        params: [v],
      };
    }
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      const b = Number(v);
      if (!v.trim() || !Number.isFinite(b)) return FALSE;
      const op = { gt: ">", gte: ">=", lt: "<", lte: "<=" }[f.op];
      return { sql: `(CASE WHEN ${num} THEN (${N}${op}? OR ${big}) WHEN ${T} IN ('missing','null') THEN 1=0 ELSE 1=1 END)`, params: [b] };
    }
    case "before":
    case "after":
    case "on_or_before":
    case "on_or_after": {
      if (!Number.isFinite(calendarDay(f.value))) return FALSE;
      const op = { before: "<", after: ">", on_or_before: "<=", on_or_after: ">=" }[f.op];
      // A date (YYYY-MM-DD) compares as text; a timestamp's day depends on
      // the condition's time zone: JavaScript decides.
      return {
        sql: `(CASE WHEN ${T}<>'text' THEN 1=0 WHEN length(${V})>10 THEN 1=1 WHEN ${d.isDate(V)} THEN ${V}${op}? ELSE 1=0 END)`,
        params: [f.value.slice(0, 10)],
      };
    }
    case "between": {
      if (isDateField) {
        const a = calendarDay(f.value),
          b = calendarDay(f.to);
        if (!Number.isFinite(a) || !Number.isFinite(b)) return FALSE;
        const [lo, hi] = a <= b ? [f.value, f.to!] : [f.to!, f.value];
        return {
          sql: `(CASE WHEN ${T}<>'text' THEN 1=0 WHEN length(${V})>10 THEN 1=1 WHEN ${d.isDate(V)} THEN ${V} BETWEEN ? AND ? ELSE 1=0 END)`,
          params: [lo.slice(0, 10), hi.slice(0, 10)],
        };
      }
      const a = Number(f.value),
        b = Number(f.to);
      if (!Number.isFinite(a) || !Number.isFinite(b)) return FALSE;
      return {
        sql: `(CASE WHEN ${num} THEN (${N} BETWEEN ? AND ? OR ${big}) WHEN ${T} IN ('missing','null') THEN 1=0 ELSE 1=1 END)`,
        params: [Math.min(a, b), Math.max(a, b)],
      };
    }
    case "checked":
      return { sql: `${T}='true'`, params: [] };
    case "unchecked":
      return { sql: `${T}<>'true'`, params: [] };
    case "empty":
      return {
        sql: `(CASE WHEN ${T} IN ('missing','null','array') THEN 1=1 WHEN ${T}='text' THEN (NOT (${d.ascii(V)}) OR ${d.blankText(V)}) ELSE ${field.type === "checkbox" ? `${T}<>'true'` : "1=0"} END)`,
        params: [],
      };
    case "notempty":
      return {
        sql: `(CASE WHEN ${T} IN ('missing','null') THEN 1=0 WHEN ${T}='array' THEN 1=1 WHEN ${T}='text' THEN (NOT (${d.ascii(V)}) OR NOT (${d.blankText(V)})) ELSE ${field.type === "checkbox" ? `${T}='true'` : "1=1"} END)`,
        params: [],
      };
    case "any_of":
    case "none_of":
    case "all_of": {
      const wanted = (f.values || []).map((x) => x.toLowerCase());
      if (!wanted.length) return f.op === "none_of" ? null : FALSE;
      if (!wanted.every((w) => ASCII.test(w))) return null;
      // A property with the tags as options (#1045, modules/shared/tag-paths.ts): a
      // tag counts as each of its ancestors – an item is one of `values`
      // or lies below one (lower(item) LIKE 'value/%', % and _ escaped).
      const tags = isTagField(field);
      const isOneOf = (x: string, values: string[]): Fragment => ({
        sql: tags
          ? `(${d.lower(x)} IN ${list(values)}${values.map(() => ` OR ${d.lower(x)} LIKE ? ESCAPE '\\'`).join("")})`
          : `${d.lower(x)} IN ${list(values)}`,
        params: tags ? [...values, ...values.map(belowPattern)] : values,
      });
      // Possibly one of `values` (an item SQL cannot compare counts as one).
      const maybe = (values: string[]): Fragment => {
        const whole = isOneOf(V, values);
        let item: Fragment = FALSE;
        const sql = `(CASE WHEN ${T}='text' THEN (NOT (${d.ascii(V)}) OR (NOT (${d.blankText(V)}) AND ${whole.sql})) WHEN ${T}='array' THEN ${c.anyItem(
          (type, text) => `(${type}<>'text' OR NOT (${d.ascii(text)}) OR ${(item = isOneOf(text, values)).sql})`,
        )} WHEN ${T} IN ('missing','null') THEN 1=0 ELSE 1=1 END)`;
        return { sql, params: [...whole.params, ...item.params] };
      };
      if (f.op === "any_of") return maybe(wanted);
      if (f.op === "all_of") return and(wanted.map((w) => maybe([w])));
      // none_of: only records that certainly hold one of them are left out.
      const whole = isOneOf(V, wanted);
      let item: Fragment = FALSE;
      const sql = `NOT (CASE WHEN ${T}='text' THEN (${d.ascii(V)} AND NOT (${d.blankText(V)}) AND ${whole.sql}) WHEN ${T}='array' THEN ${c.anyItem(
        (type, text) => `(${type}='text' AND ${d.ascii(text)} AND ${(item = isOneOf(text, wanted)).sql})`,
      )} ELSE 1=0 END)`;
      return { sql, params: [...whole.params, ...item.params] };
    }
    default:
      return null;
  }
}
function and(parts: (Fragment | null)[]): Fragment | null {
  const known = parts.filter((p): p is Fragment => !!p);
  if (!known.length) return null;
  if (known.some((p) => p === FALSE)) return FALSE;
  return { sql: known.map((p) => `(${p.sql})`).join(" AND "), params: known.flatMap((p) => p.params) };
}
function or(parts: (Fragment | null)[]): Fragment | null {
  if (!parts.every((p) => p !== null)) return null;
  const known = parts.filter((p) => p !== FALSE);
  if (!known.length) return FALSE;
  return { sql: known.map((p) => `(${p.sql})`).join(" OR "), params: known.flatMap((p) => p.params) };
}
// The filter group as SQL, true for at least every record
// matchesFilterGroup() keeps; null when nothing can be narrowed. `hidden`:
// properties whose cells the reader does not see (they count as empty).
export function filterSql(group: FilterGroup, fields: Field[], hidden: Set<string> = new Set()): Fragment | null {
  const d = dialect();
  const byId = new Map(fields.map((f) => [f.id, f]));
  const node = (g: FilterGroup): Fragment | null => {
    const rules = g.rules.filter((rule) => filterCount(rule) > 0);
    if (!rules.length) return null;
    const parts = rules.map((rule) => {
      if (rule.kind === "group") return node(rule);
      const field = byId.get(rule.field);
      // matchesFilterGroup(): a condition on an unknown property is false.
      if (!field) return FALSE;
      if (hidden.has(field.id)) return null;
      return condition(d, rule, field, fields);
    });
    return g.join === "and" ? and(parts) : or(parts);
  };
  return node(group);
}

// The properties a filter group reads.
function filterFieldIds(group: FilterGroup, out = new Set<string>()) {
  for (const rule of group.rules) {
    if (rule.kind === "group") filterFieldIds(rule, out);
    else out.add(rule.field);
  }
  return out;
}

export type DatabaseQuery = {
  // Search text (as the table's search box).
  query?: string;
  // The search only in this property (#1171, QueryLabels.searchIn).
  searchIn?: string;
  offset?: number;
  // Records of the answer; all when left out.
  limit?: number;
  now?: Date;
  labels?: QueryLabels;
  // Related data already read (relatedData()), e.g. for an answer that
  // sends it along; otherwise read only when a rollup, subtask progress or a
  // sort or search by a relation needs it.
  related?: Related;
  // Properties left out besides those hidden from the person: no values,
  // and nothing filtered or sorted by them.
  hidden?: ReadonlySet<string>;
  // Only the number of records the view shows.
  countOnly?: boolean;
  // The reader's role on the database page, when known.
  role?: Role | null;
  // The records with their stored cells (as visibleRows() gives them), not
  // computed – the app computes them itself (modules/api/row-window.ts).
  stored?: boolean;
  // Only these cells of every record of the view, in its order – no whole
  // records, no page: the footer's calculations (modules/api/row-window.ts). Where
  // the answer needs computed cells anyway (a search, a filter or sort on
  // a formula, …, or one of these is computed) the records come whole.
  cells?: string[];
  // With `cells`: of the computed properties only these are worked out
  // for every record (the footer sums up a rollup, not every formula).
  computeOnly?: string[];
  // A condition on the stored records (columns of `rows`, unqualified) the
  // view's own filter does not express: only records that may match it
  // are read at all – a calendar's days (modules/mobile/mobile-widgets.ts). It may let
  // through more than the caller shows, never fewer.
  within?: { sql: string; params: Param[] };
  // Computed cells whatever the view reads (a calendar placed by a
  // formula, #1385).
  computed?: boolean;
};
type Light = {
  id: string;
  position: number;
  access?: string;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
  updated_by?: string | null;
  number?: number | null;
  [key: `c${number}`]: string | null;
};

type StoredRow = Omit<Row, "cells"> & { cells: string };
type QueryView = Pick<View, "filters" | "filterGroup" | "sorts" | "rowOrder">;
type ProjectedRow = Pick<Row, "id" | "position" | "cells">;
type QueryResult<T> = Promise<{ total: number; rows: T[] }>;

// What queryRows(visibleRows(rows), fields, view, query, related, …) gives,
// sliced to [offset, offset + limit): the records with computed cells, and
// how many there are in all. `fields`: the properties as the caller passes
// them to queryRows() (the visible ones, or all with hidden cells empty).
export function queryDatabaseRows(
  user: Identity, page: Page, fields: Field[], view: QueryView, options: DatabaseQuery & { cells: string[] },
): QueryResult<ProjectedRow>;
export function queryDatabaseRows(
  user: Identity, page: Page, fields: Field[], view: QueryView, options?: DatabaseQuery,
): QueryResult<Row & { role: Role }>;
export async function queryDatabaseRows(
  user: Identity,
  page: Page,
  fields: Field[],
  view: QueryView,
  options: DatabaseQuery = {},
): QueryResult<ProjectedRow> {
  const d = dialect();
  const now = options.now || new Date();
  const query = options.query || "";
  const offset = Math.max(0, options.offset || 0);
  const role = options.role !== undefined ? options.role : await pageRole(user, page);
  if (!role) return { total: 0, rows: [] };
  const hidden = new Set([...(await hiddenFieldsFor(user, page, undefined, role)), ...(options.hidden ?? [])]);
  const resolve = await rowRoleResolver(user, page, role);
  const labels: QueryLabels | undefined = options.searchIn ? { ...options.labels, searchIn: options.searchIn } : options.labels;
  // "Ich" stands for the reader (modules/database-model/me-filter.ts).
  const group = resolveMeGroup(effectiveFilterGroup(view), fields, user.id);
  view = { ...view, filters: [], filterGroup: group };
  const where = filterSql(group, fields, hidden);
  if (where === FALSE) return { total: 0, rows: [] };
  const byId = new Map(fields.map((f) => [f.id, f]));
  const sorts = view.sorts || [];
  const reads = filterFieldIds(group);
  for (const s of sorts) reads.add(s.field);
  const only = options.cells?.filter((id) => byId.has(id)) ?? null;
  const isComputed = (id: string) => {
    const field = byId.get(id);
    return !!field && COMPUTED.has(field.type);
  };
  const cellsOnly = only && !only.some(isComputed);
  if (cellsOnly) for (const id of only) reads.add(id);
  const asShown = (r: StoredRow) => {
    const rowRole = resolve(r);
    return rowRole ? [Object.assign(r, { cells: stripCells<Row["cells"]>(JSON.parse(r.cells), hidden), role: rowRole })] : [];
  };
  // Whole records of the database (`filter`: more conditions on `id`), as
  // visibleRows() gives them.
  const full = async (filter: string, filterParams: Param[]) =>
    (await all<StoredRow>(`SELECT * FROM rows WHERE page_id=?${filter} ORDER BY position`, page.id, ...filterParams)).flatMap(asShown);
  let related = options.related;
  const loadRelated = async () => (related ??= needsRelatedRows(fields, view, query) ? await relatedData(user, page) : { related: {}, relatedSchemas: {} });
  // The search (#1170): the records whose cells contain the text, from the
  // index; what it cannot answer stays with queryRows() (`search`).
  let search = query;
  let found: string[] | null = null;
  if (query) {
    const hits = await searchCells(page, fields, hidden, query, { labels, related: loadRelated });
    if (hits) {
      if (hits.computed.length) {
        // Rollups, progress, formulas with now() …: computed, as before,
        // for the records not found yet.
        const q = query.toLowerCase();
        const { related: rel, relatedSchemas } = await loadRelated();
        const { textOf, labelOf } = cellLabels(fields, rel, relatedSchemas, labels ?? {});
        for (const r of await full("", [])) {
          if (hits.ids.has(r.id)) continue;
          const cells = computedCells(r, fields, rel, relatedSchemas, now);
          if (hits.computed.some((f) => textOf(f.id, cells[f.id]).toLowerCase().includes(q) || !!labelOf(f.id, cells[f.id])?.toLowerCase().includes(q))) hits.ids.add(r.id);
        }
      }
      if (!hits.ids.size) return { total: 0, rows: [] };
      found = [...hits.ids];
      search = "";
    }
  }
  const inner = `${found ? ` AND id IN ${sql.jsonValues()}` : ""}${options.within ? ` AND (${options.within.sql})` : ""}`;
  const innerParams: Param[] = [...(found ? [JSON.stringify(found)] : []), ...(options.within?.params ?? [])];
  // Computed cells, a search, or a sort by the titles of related records.
  const computed =
    !!options.computed ||
    !!search ||
    [...reads].some(isComputed) ||
    sorts.some((s) => byId.get(s.field)?.type === "relation");
  const params: Param[] = [page.id, ...innerParams, ...(where?.params || [])];
  const condition = where ? ` AND (${where.sql})` : "";
  const compute = async (rows: (Row & { role: Role })[]) => {
    if (options.stored) return rows;
    const { related: rel, relatedSchemas } = related || options.limit === undefined ? await loadRelated() : await relatedForRows(user, page, fields, rows);
    const only = options.computeOnly ? new Set(options.computeOnly) : undefined;
    return rows.map((r) => ({ ...r, cells: computedCells(r, fields, rel, relatedSchemas, now, only) }));
  };
  const slice = <T>(rows: T[]) => (options.limit === undefined ? rows.slice(offset) : rows.slice(offset, offset + options.limit));

  if (computed) {
    // Computed cells or a search: the records SQL let through, whole, through
    // queryRows() itself.
    const rows = await full(where ? ` AND id IN (SELECT r.id FROM ${d.from(inner)}${condition})` : inner, where ? params : innerParams);
    // The search also finds a record by its text, as in the view
    // (queryRows() reads the preview the records carry there).
    if (search) {
      const { previews } = await recordPreviews(page.id, rows);
      for (const r of rows) r.preview = previews.get(r.id) ?? r.preview;
    }
    const { related: rel, relatedSchemas } = await loadRelated();
    const queryView: View = { id: "", name: "", type: "table", ...view };
    const shown = queryRows(rows, fields, queryView, search, rel, relatedSchemas, now, labels);
    if (options.countOnly) return { total: shown.length, rows: [] };
    if (!options.stored) return { total: shown.length, rows: slice(shown) };
    const byId = new Map(rows.map((r) => [r.id, r]));
    return { total: shown.length, rows: slice(shown).map((r) => byId.get(r.id)!) };
  }

  if (!cellsOnly && !filterCount(group) && !sorts.length && !view.rowOrder?.length) {
    // No filter, no order of its own: the page straight from SQL, without
    // the records hidden from this reader.
    const restricted = `FROM rows${sql.name === "sqlite" ? " INDEXED BY rows_restricted" : ""} WHERE page_id=?`;
    const seen =
      role === "owner"
        ? null
        : JSON.stringify(
            (await all<{ id: string; access: string; created_by: string | null }>(`SELECT id,access,created_by ${restricted} AND access<>'inherit' AND (created_by IS NULL OR created_by<>?)`, page.id, user.id))
              .filter((r) => r.access !== "readonly" && resolve(r))
              .map((r) => r.id),
          );
    const shown = `${inner}${seen === null ? "" : ` AND (access IN ('inherit','readonly') OR created_by=? OR id IN ${sql.jsonValues()})`}`;
    const shownParams: Param[] = [page.id, ...innerParams, ...(seen === null ? [] : [user.id, seen])];
    const count = `(SELECT count(*) FROM rows WHERE page_id=?${inner})${seen === null ? "" : `-(SELECT count(*) ${restricted}${inner} AND access<>'inherit' AND access<>'readonly' AND (created_by IS NULL OR created_by<>?) AND id NOT IN ${sql.jsonValues()})`}`;
    const countParams: Param[] = [page.id, ...innerParams, ...(seen === null ? [] : shownParams)];
    if (options.countOnly) return { total: Number((await all<{ n: number }>(`SELECT ${count} AS n`, ...countParams))[0]?.n || 0), rows: [] };
    const limit = options.limit;
    if (limit === undefined && !offset) {
      const rows = await full(shown, shownParams.slice(1));
      return { total: rows.length, rows: await compute(rows) };
    }
    const records = `FROM rows WHERE page_id=?${shown} ORDER BY position,id${limit !== undefined ? " LIMIT ?" : d.noLimit}${offset ? " OFFSET ?" : ""}`;
    const pageParams: Param[] = [...countParams, ...shownParams, ...(limit !== undefined ? [limit] : []), ...(offset ? [offset] : [])];
    type Counted = StoredRow & { shown_total: number };
    const found = await all<Counted>(
      offset || limit === 0
        ? `SELECT p.*,t.n AS shown_total FROM (SELECT ${count} AS n) t LEFT JOIN (SELECT * ${records}) p ON 1=1 ORDER BY p.position,p.id`
        : `SELECT rows.*,${count} AS shown_total ${records}`,
      ...pageParams,
    );
    const total = Number(found[0]?.shown_total ?? 0);
    const rows = found.flatMap(({ shown_total: _total, ...r }) => (r.id ? asShown(r) : []));
    return { total, rows: await compute(rows) };
  }

  // The cells the filter and the sorts read, nothing else.
  const ids = [...reads].filter((id) => {
    const field = byId.get(id);
    return !hidden.has(id) && (!field || !isColumn(field.type));
  });
  const safe = ids.every((id) => SAFE_ID.test(id));
  const columns = safe ? ids.map((id, i) => `,${d.extract(id)} AS c${i}`).join("") : ",r.cells";
  const light = await all<Light & { cells?: string }>(
    `SELECT r.id,r.position,r.access,r.created_by,r.created_at,r.updated_at,r.updated_by,r.number${columns} FROM ${d.from(inner)}${condition} ORDER BY r.position`,
    ...params,
  );
  const fieldIds = new Set(fields.map((f) => f.id));
  const candidates: ProjectedRow[] = [];
  for (const r of light) {
    if (!resolve(r)) continue;
    const cells: Row["cells"] = {};
    const all: Row["cells"] | null = safe ? null : JSON.parse(r.cells || "{}");
    ids.forEach((id, i) => {
      const raw = safe ? r[`c${i}`] : all![id] === undefined ? null : JSON.stringify(all![id]);
      if (raw === null || raw === undefined) return;
      let value: Row["cells"][string] = JSON.parse(raw);
      // computedCells(): a number that is not finite is an error.
      if (isCellNumber(value) && !Number.isFinite(value) && fieldIds.has(id)) value = "#ERROR";
      cells[id] = value;
    });
    for (const id of reads) {
      const field = byId.get(id);
      if (field && isColumn(field.type))
        cells[id] = field.type === "id" ? ticketId(field, r.number) : r[field.type];
    }
    candidates.push({ id: r.id, position: r.position, cells });
  }
  const matched = candidates.filter((r) => matchesFilterGroup(r.cells, group, fields, now));
  if (options.countOnly) return { total: matched.length, rows: [] };
  if (sorts.length || view.rowOrder?.length) matched.sort(rowComparator(fields, view, {}, {}, options.labels));
  // The cells asked for (and those the filter and sorts read), of every record.
  if (cellsOnly) return { total: matched.length, rows: matched };
  const wanted = slice(matched).map((r) => r.id);
  if (!wanted.length) return { total: matched.length, rows: [] };
  const loaded = new Map(
    (await full(` AND id IN ${sql.jsonValues()}`, [JSON.stringify(wanted)])).map((r) => [r.id, r]),
  );
  const rows = wanted.flatMap((id) => (loaded.has(id) ? [loaded.get(id)!] : []));
  return { total: matched.length, rows: await compute(rows) };
}
