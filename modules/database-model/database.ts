import { isCellNumber, isCellText } from "./empty-value";
import { rowOrderRanks } from "./row-order";
import { aggregateRollup } from "./rollups";
import type { Field, Row, View } from "@/modules/shared/types";
import { cellText } from "@/modules/shared/cell-text";
import { isFormattedText, toPlain } from "@/modules/shared/inline-markdown";
export { cellText } from "@/modules/shared/cell-text";
export { matches } from "./database-filters";
import { effectiveFilterGroup, matchesFilterGroup } from "./database-filters";
import { resolveMeGroup } from "./me-filter";
import {
  evaluateFormula,
  FormulaFault,
  formulaErrorMessage,
  formulaReferences,
  isFormulaError,
  type FormulaDiagnostic,
} from "@/modules/shared/formula";
export { formula } from "@/modules/shared/formula";
import { ticketId } from "./ticket-ids";
import { subtaskProgress } from "./subtasks";
import { isTimestampType } from "./date-field-types";
import { sqlTimestampToIso } from "@/modules/shared/date-values";
import { compareOptionKeys, optionKey, optionPositions, sortsByOptionOrder, type OptionKey } from "./option-order";
// Created and edited time as ISO instants for formulas and rollups (#129).
const asInstant = (field: Field, value: Row["cells"][string]) =>
  isTimestampType(field.type) ? sqlTimestampToIso(value) : value;
// The names a formula reads, per source (null: any, prop() with a computed
// name, or a formula that does not compile). A formula reads its record's
// properties only by these names (modules/shared/formula.ts property()), so only they
// need a getter: defining one per property and alias for every formula of
// every record was most of computing 65,000 records (#1170).
const formulaNames = new Map<string, Set<string> | null>();
function namesRead(source: string) {
  let names = formulaNames.get(source);
  if (names === undefined) {
    const refs = formulaReferences(source);
    names = refs && !refs.dynamic ? new Set(refs.names) : null;
    if (formulaNames.size > 5000) formulaNames.clear();
    formulaNames.set(source, names);
  }
  return names;
}
// The types computedCells works out (the others are the stored value).
const RESOLVED_TYPES = new Set<string>(["created_at", "updated_at", "created_by", "updated_by", "id", "progress", "rollup", "formula"]);
type CellSource = Pick<Row, "cells"> & Partial<Row>;
// The records of a related database by id, built once per list: a rollup
// filtered all of them for every record (50,000 records over 2,000
// related ones: 1.3 s instead of 0.24 s). The lists computedCells() gets
// are not changed in place, so the list is the key.
const recordIndexes = new WeakMap<readonly Row[], Map<string, { row: Row; at: number }>>();
function recordIndex(rows: readonly Row[]) {
  let index = recordIndexes.get(rows);
  if (!index) {
    index = new Map();
    rows.forEach((row, at) => index!.has(row.id) || index!.set(row.id, { row, at }));
    recordIndexes.set(rows, index);
  }
  return index;
}
export function computedCells(
  row: CellSource,
  fields: Field[],
  related: Record<string, Row[]> = {},
  schemas: Record<string, Field[]> = {},
  now: Date = new Date(),
  // Only these computed properties (the others keep their stored cell):
  // the footer's calculations (modules/api/row-window.ts). What they read is still
  // worked out through every property.
  only?: ReadonlySet<string>,
): Row["cells"] {
  return computedCellsDetailed(row, fields, related, schemas, now, only).cells;
}
export function computedCellsDetailed(
  row: CellSource,
  fields: Field[],
  related: Record<string, Row[]> = {},
  schemas: Record<string, Field[]> = {},
  now: Date = new Date(),
  only?: ReadonlySet<string>,
) {
  const cache = new Map<string, Row["cells"][string]>();
  const diagnostics: Record<string, FormulaDiagnostic> = {};
  let evaluations = 0;
  function resolve(
    record: CellSource,
    properties: Field[],
    field: Field,
    trail: Set<string>,
  ): Row["cells"][string] {
    const key = `${record.page_id}:${record.id}:${field.id}`;
    if (cache.has(key)) return cache.get(key);
    if (trail.has(key)) return "#CYCLE";
    if (trail.size > 50 || ++evaluations > 10000) return "#LIMIT";
    const next = new Set(trail).add(key);
    let value = Object.hasOwn(record.cells, field.id)
      ? record.cells[field.id]
      : undefined;
    if (field.type === "created_at" || field.type === "updated_at" || field.type === "created_by" || field.type === "updated_by")
      value = record[field.type];
    if (field.type === "id") value = ticketId(field, record.number);
    if (field.type === "progress")
      value = record.id !== undefined && record.page_id !== undefined
        ? subtaskProgress({ id: record.id }, field, related[record.page_id] || [])
        : null;
    if (field.type === "rollup") {
      const relation = properties.find(
        (f) => f.id === field.relationField && f.type === "relation",
      );
      if (!relation?.relationPage) value = "#RELATION";
      else if (!Object.hasOwn(related, relation.relationPage))
        value = "#ACCESS";
      else {
        const ids = record.cells[relation.id];
        // In the related database's order, each record once (as a filter
        // over all of them gave).
        const index = recordIndex(related[relation.relationPage]);
        const linked = [...new Set<Row["cells"][string]>(Array.isArray(ids) ? ids : [])]
          .flatMap((id) => (isCellText(id) ? (index.get(id) ?? []) : []))
          .sort((a, b) => a.at - b.at)
          .map((e) => e.row);
        const targetFields = schemas[relation.relationPage];
        const target = targetFields?.find((f) => f.id === field.rollupField);
        if (
          field.aggregate !== "count" &&
          field.aggregate !== undefined &&
          targetFields &&
          !target
        )
          value = "#PROPERTY";
        else {
          const values = linked.map((r) =>
            target && targetFields
              ? asInstant(target, resolve(r, targetFields, target, next))
              : r.cells[field.rollupField || ""],
          );
          const error = values.find(
            (v) =>
              isCellText(v) &&
              /^#(CYCLE|LIMIT|ACCESS|PROPERTY|RELATION|ERROR|DIV)/.test(v),
          );
          value =
            field.aggregate === "count" || !field.aggregate
              ? linked.length
              : error || aggregateRollup(values, field.aggregate, target?.type);
        }
      }
    }
    if (field.type === "formula") {
      const refs = { ...record.cells };
      const read = namesRead(field.formula || "");
      for (const alias of ["name", "id"] as const)
        for (const prop of properties) {
          const name = prop[alias];
          if (read && !read.has(name)) continue;
          Object.defineProperty(refs, name, {
            configurable: true,
            enumerable: true,
            get: () => {
              const v = asInstant(prop, resolve(record, properties, prop, next));
              if (
                ["formula", "rollup"].includes(prop.type) &&
                isFormulaError(v)
              )
                throw new FormulaFault({
                  code: v,
                  message: formulaErrorMessage(v),
                  start: 0,
                  end: 0,
                });
              // Formatted text (#126) reads as plain text in formulas.
              return isFormattedText(prop, properties) && isCellText(v) ? toPlain(v) : v;
            },
          });
        }
      const result = evaluateFormula(field.formula || "", refs, { now });
      value = result.ok ? result.value : result.error.code;
      if (!result.ok && record.id === row.id && record.page_id === row.page_id)
        diagnostics[field.id] = result.error;
    }
    if (isCellNumber(value) && !Number.isFinite(value)) value = "#ERROR";
    cache.set(key, value);
    return value;
  }
  const result = { ...row.cells };
  for (const f of fields) {
    // Stored values as they are (non-finite numbers aside): resolving them
    // allocated a trail and a cache entry per cell – for 70,000 records half
    // of a view's filter, sort and search time.
    let value: Row["cells"][string];
    if (RESOLVED_TYPES.has(f.type) && (!only || only.has(f.id))) value = resolve(row, fields, f, new Set());
    else {
      value = Object.hasOwn(row.cells, f.id) ? row.cells[f.id] : undefined;
      if (isCellNumber(value) && !Number.isFinite(value)) value = "#ERROR";
    }
    // An id that is no plain key ("__proto__") as an own property, the
    // others by assignment (defineProperty is several times slower).
    if (f.id === "__proto__") Object.defineProperty(result, f.id, { value, enumerable: true, configurable: true, writable: true });
    else result[f.id] = value;
  }
  return { cells: result, diagnostics };
}
export type QueryLabels = {
  members?: readonly { id: string; name: string }[];
  sprints?: readonly { id: string; name: string }[];
  // The reader: "Ich" in a person filter stands for them (modules/database-model/me-filter.ts).
  me?: string | null;
  // The search only in this property (#1171): its text and the names it
  // shows, not the record's text or other properties. Unset: every
  // property but those left out of the search (Field.searchable false)
  // and the record's text – never cells of no property (a removed
  // property's values).
  searchIn?: string;
};
const personTypes = new Set<Field["type"]>(["person", "created_by", "updated_by"]);
// The text of a cell and the names of people, related records and sprints,
// as search and sorting read them. Formatted text (#126) reads as plain text.
// (modules/databases/cell-search.ts reads them as the search here does.)
export function cellLabels(
  fields: Field[],
  related: Record<string, Row[]>,
  schemas: Record<string, Field[]>,
  labels: QueryLabels,
) {
  const formatted = new Set(fields.filter((f) => isFormattedText(f, fields)).map((f) => f.id));
  const textOf = (id: string, v: Row["cells"][string]) => (formatted.has(id) ? toPlain(cellText(v)) : cellText(v));
  // People, related records and sprints by the names the table shows
  // (modules/database-model/database-groups.ts); undefined for other properties.
  const members = new Map(labels.members?.map((m) => [m.id, m.name])),
    sprints = new Map(labels.sprints?.map((m) => [m.id, m.name])),
    byId = new Map(fields.map((f) => [f.id, f]));
  const titles = new Map<string, Map<string, string>>();
  const relatedTitles = (page: string) => {
    if (!titles.has(page)) {
      const key = schemas[page]?.[0]?.id || "title";
      titles.set(page, new Map((related[page] || []).map((r) => [r.id, toPlain(cellText(r.cells[key]))])));
    }
    return titles.get(page)!;
  };
  const labelOf = (id: string, v: Row["cells"][string]): string | undefined => {
    const f = byId.get(id);
    const names =
      f?.type === "relation"
        ? relatedTitles(f.relationPage || "")
        : f && personTypes.has(f.type) && labels.members
          ? members
          : f?.type === "sprint" && labels.sprints
            ? sprints
            : undefined;
    if (!names) return undefined;
    const ids = Array.isArray(v) ? v : v === null || v === undefined || v === "" ? [] : [v];
    return ids.map((x) => names.get(String(x)) ?? "").filter(Boolean).join(", ");
  };
  return { textOf, labelOf };
}
// One collator for all comparisons: the order of
// a.localeCompare(b, "de", { numeric: true }) without a collator per call
// (#383: that was most of a sorted query's time).
const collator = new Intl.Collator("de", { numeric: true });
// The order of a view: its sorts (numbers as numbers, select and
// multi-select by their options' order, everything else by the text the
// table shows), then the saved row order, then the position.
// A value that sorts as empty: nothing, an empty text or an empty list.
export const sortsEmpty = (v: Row["cells"][string]) => v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);
// `cells` are the computed cells, at least those of the sorted properties.
// `population`: the records the comparator will see (their cells); text
// sorts then compare collation ranks worked out once – the distinct texts
// sorted with the collator – instead of collating the texts on every
// comparison. `rankCache` keeps those ranks across calls (QueryCache).
// Records outside the population are collated as before; both give the
// same order.
export function rowComparator(
  fields: Field[],
  view: Pick<View, "sorts" | "rowOrder">,
  related: Record<string, Row[]> = {},
  schemas: Record<string, Field[]> = {},
  labels: QueryLabels = {},
  population?: readonly { cells: Row["cells"] }[],
  rankCache?: Map<string, WeakMap<object, number>>,
) {
  const ranks = rowOrderRanks(view.rowOrder);
  const { textOf, labelOf } = cellLabels(fields, related, schemas, labels);
  const sorts = view.sorts || [];
  // Select and multi-select properties with options sort by the options'
  // order (#1105, modules/database-model/option-order.ts): their keys, once per row and sort.
  const byId = new Map(fields.map((f) => [f.id, f]));
  // A sort with `by: "name"` keeps the names' alphabetical order.
  const optionSorts = sorts.map((s) => {
    const f = byId.get(s.field);
    return s.by !== "name" && sortsByOptionOrder(f) ? { positions: optionPositions(f!), keys: new WeakMap<object, OptionKey>() } : null;
  });
  const keyOf = (i: number, cells: Row["cells"]) => {
    const o = optionSorts[i]!;
    let key = o.keys.get(cells);
    if (!key) {
      key = optionKey(o.positions, cells[sorts[i].field]);
      o.keys.set(cells, key);
    }
    return key;
  };
  // The sort text of a row, once per row and sort.
  const keys = sorts.map(() => new WeakMap<object, string>());
  const sortText = (i: number, cells: Row["cells"]) => {
    let text = keys[i].get(cells);
    if (text === undefined) {
      const id = sorts[i].field,
        v = cells[id];
      text = labelOf(id, v) ?? textOf(id, v);
      keys[i].set(cells, text);
    }
    return text;
  };
  // Collation ranks per sort, worked out when first needed; for this
  // comparator in a Map (faster to read than the kept WeakMap).
  const collation: (Map<object, number> | null | undefined)[] = sorts.map(() => undefined);
  const rankMap = (i: number) => {
    if (collation[i] !== undefined) return collation[i];
    if (!population) return (collation[i] = null);
    const id = sorts[i].field;
    const cached = rankCache?.get(id);
    if (cached) {
      const local = new Map<object, number>();
      let complete = true;
      for (const r of population) {
        if (sortsEmpty(r.cells[id])) continue;
        const rank = cached.get(r.cells);
        if (rank === undefined) {
          complete = false;
          break;
        }
        local.set(r.cells, rank);
      }
      if (complete) return (collation[i] = local);
    }
    const texts = new Map<object, string>();
    for (const r of population) if (!sortsEmpty(r.cells[id])) texts.set(r.cells, sortText(i, r.cells));
    const order = collationOrder(texts.values());
    const local = new Map<object, number>(),
      kept = new WeakMap<object, number>();
    for (const [cells, text] of texts) {
      const rank = order.get(text)!;
      local.set(cells, rank);
      kept.set(cells, rank);
    }
    rankCache?.set(id, kept);
    return (collation[i] = local);
  };
  const compareText = (i: number, a: Row["cells"], b: Row["cells"]) => {
    const map = rankMap(i);
    const ra = map?.get(a),
      rb = map?.get(b);
    return ra !== undefined && rb !== undefined ? ra - rb : collator.compare(sortText(i, a), sortText(i, b));
  };
  return (a: Pick<Row, "id" | "position" | "cells">, b: Pick<Row, "id" | "position" | "cells">) => {
    for (let i = 0; i < sorts.length; i++) {
      const s = sorts[i];
      const av = a.cells[s.field],
        bv = b.cells[s.field];
      // Empty values always go last, whatever the direction (#551, like
      // Notion and AFFiNE): a date sorted ascending no longer starts with
      // every record that has none.
      const ae = sortsEmpty(av),
        be = sortsEmpty(bv);
      if (ae !== be) return ae ? 1 : -1;
      if (ae) continue;
      if (optionSorts[i]) {
        const ka = keyOf(i, a.cells),
          kb = keyOf(i, b.cells);
        // Values that are no option come after the known ones, either way.
        if (ka.tier !== kb.tier) return ka.tier - kb.tier;
        const o = compareOptionKeys(ka, kb);
        if (o) return s.direction === "asc" ? o : -o;
        continue;
      }
      const n =
        isCellNumber(av) && isCellNumber(bv)
          ? av - bv
          : compareText(i, a.cells, b.cells);
      if (n) return s.direction === "asc" ? n : -n;
    }
    return (
      (ranks.get(a.id) ?? Infinity) - (ranks.get(b.id) ?? Infinity) ||
      a.position - b.position
    );
  };
}
// The collation rank of each distinct text: equal ranks for texts the
// collator holds equal ("01" and "1" with numeric collation), so comparing
// ranks gives the sign collator.compare gives.
export function collationOrder(texts: Iterable<string>) {
  const distinct = [...new Set(texts)].sort(collator.compare);
  const order = new Map<string, number>();
  let rank = 0;
  for (let i = 0; i < distinct.length; i++) {
    if (i && collator.compare(distinct[i - 1], distinct[i]) !== 0) rank++;
    order.set(distinct[i], rank);
  }
  return order;
}
// Whether a query has to read records of other databases: rollups and
// subtask progress compute from them, sorting and search by a relation
// read the linked records' titles.
export function needsRelatedRows(fields: Field[], view: Pick<View, "sorts">, query = "") {
  const byId = new Map(fields.map((f) => [f.id, f]));
  return (
    fields.some((f) => f.type === "rollup" || f.type === "progress") ||
    (view.sorts || []).some((s) => byId.get(s.field)?.type === "relation") ||
    (!!query && fields.some((f) => f.type === "relation"))
  );
}
// What queryRows() can keep between calls for one view – a search typed
// letter by letter in a large database: per record version its computed
// cells and the lower-cased texts the search reads, and per sorted
// property the collation ranks. Kept while the properties, the related
// records, their schemas, the clock and the labels are the same (the same
// objects); a record by its object, as long as its cells object, version
// and time of change are the same.
export type QueryCache = {
  deps: unknown[];
  computed: WeakMap<object, { source: object; version: number; updated: string; cells: Row["cells"] }>;
  search: WeakMap<object, { cells: object; preview: unknown; scope: string; text: string }>;
  ranks: Map<string, WeakMap<object, number>>;
};
export function createQueryCache(): QueryCache {
  return { deps: [], computed: new WeakMap(), search: new WeakMap(), ranks: new Map() };
}
// The search texts of a record joined by NUL: a query without NUL is found
// in the joined text exactly when it is found in one of them.
const SEARCH_JOIN = "\u0000";
export function queryRows<T extends Row>(
  rows: T[],
  fields: Field[],
  view: View,
  query = "",
  related: Record<string, Row[]> = {},
  schemas: Record<string, Field[]> = {},
  now: Date = new Date(),
  // Names for people and sprints, so they sort and are found by name.
  labels: QueryLabels = {},
  cache?: QueryCache,
) {
  const filters = resolveMeGroup(effectiveFilterGroup(view), fields, labels.me);
  const { textOf, labelOf } = cellLabels(fields, related, schemas, labels);
  const q = query.toLowerCase();
  // One property (#1171), or all but those left out of the search (#1170).
  const scope = labels.searchIn || "";
  const scoped = !!scope && fields.some((f) => f.id === scope);
  const unsearched = new Set(fields.filter((f) => f.searchable === false).map((f) => f.id));
  const known = new Set(fields.map((f) => f.id));
  if (cache) {
    // Left out (a new {} on every call) counts as the same.
    const empty = (o: typeof related | typeof schemas) => (Object.keys(o).length ? o : null);
    // The related databases one by one (the view builds a new object for
    // them with every change of its own records). The records themselves,
    // passed again as related[this database], count only where something
    // reads other records of this database: a relation to it (a rollup, a
    // title), a progress property. Otherwise a record's computed cells
    // depend on its own cells only, which `computed` below checks per
    // record – an edit in a database of 5,000 records with a formula no
    // longer computes all of them anew (163 → 5 ms).
    const readsOwn = (pageId: string) =>
      fields.some((f) => f.type === "progress" || (f.type === "relation" && f.relationPage === pageId)) ||
      Object.values(schemas).some((list) => list.some((f) => f.type === "relation" && f.relationPage === pageId));
    const relatedDeps = Object.keys(related)
      .sort()
      .flatMap((pageId) => (related[pageId] === rows && !readsOwn(pageId) ? [pageId] : [pageId, related[pageId]]));
    const deps = [fields, ...relatedDeps, empty(schemas), now.getTime(), labels.members, labels.sprints];
    if (deps.length !== cache.deps.length || deps.some((d, i) => d !== cache.deps[i])) Object.assign(cache, createQueryCache(), { deps });
  }
  const computed = (r: T) => {
    const kept = cache?.computed.get(r);
    if (kept && kept.source === r.cells && kept.version === r.version && kept.updated === r.updated_at) return kept.cells;
    const cells = computedCells(r, fields, related, schemas, now);
    cache?.computed.set(r, { source: r.cells, version: r.version, updated: r.updated_at, cells });
    return cells;
  };
  const texts = (r: T, cells: Row["cells"]) => {
    const parts: string[] = [];
    if (scope) {
      if (!scoped) return parts;
      const v = cells[scope];
      parts.push(textOf(scope, v).toLowerCase());
      const label = labelOf(scope, v);
      if (label) parts.push(label.toLowerCase());
      return parts;
    }
    if (r.preview) parts.push(r.preview.text.toLowerCase());
    for (const [id, v] of Object.entries(cells)) {
      if (unsearched.has(id) || !known.has(id)) continue;
      parts.push(textOf(id, v).toLowerCase());
      const label = labelOf(id, v);
      if (label) parts.push(label.toLowerCase());
    }
    return parts;
  };
  const found = (r: T, cells: Row["cells"]) => {
    if (q.includes(SEARCH_JOIN)) return texts(r, cells).some((text) => text.includes(q));
    const kept = cache?.search.get(r);
    if (kept && kept.cells === cells && kept.preview === r.preview && kept.scope === scope) return kept.text.includes(q);
    const text = texts(r, cells).join(SEARCH_JOIN);
    cache?.search.set(r, { cells, preview: r.preview, scope, text });
    return text.includes(q);
  };
  const all = rows.map((r) => ({ row: r, cells: computed(r) }));
  const shown = all
    .filter(({ row, cells }) => matchesFilterGroup(cells, filters, fields, now) && (!query || found(row, cells)))
    .map(({ row, cells }) => ({ ...row, cells }));
  // The ranks of text sorts over all records (kept for the next search),
  // or over the shown ones only.
  return shown.sort(rowComparator(fields, view, related, schemas, labels, cache ? all : shown, cache?.ranks));
}
