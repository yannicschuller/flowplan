// Filters by a rollup that lists linked records (#2003): such a rollup holds
// the records' ids like a relation, so its conditions are chosen from the
// records that appear in it. Conditions typed as text before stay as they
// are. Everything here reads the records and properties the server sent this
// person (lib/related-data.ts), never more.
import { cellText } from "./cell-text";
import { listedDatabase } from "./cell-label";
import { operatorsFor } from "./database-filters";
import { THIS_RECORD } from "./this-record";
import type { Field, Filter, Row } from "./types";

type Context = { fields: Field[]; related?: Record<string, Row[]>; schemas?: Record<string, Field[]> };

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** The database whose records a rollup lists; undefined for every other property. */
export const rollupDatabase = (field: Field | undefined, ctx: Context) => (field?.type === "rollup" ? listedDatabase(field, ctx) : undefined);

/** The operators a condition on this property offers, a relation's for a rollup of records. */
export const conditionOperators = (field: Field | undefined, ctx: Context): Filter["op"][] =>
  operatorsFor(field && rollupDatabase(field, ctx) ? { ...field, type: "relation" } : field);

/** Whether the condition compares text instead of naming records: "contains …", or a word typed before there was a list. */
export const comparesText = (node: Pick<Filter, "op" | "value">) =>
  !operatorsFor({ type: "relation" } as Field).includes(node.op) || (["eq", "neq"].includes(node.op) && !!node.value && !UUID.test(node.value));

// The ids a property of these records lists, through rollups of rollups:
// one walk over the links instead of computing the rollup of every record.
function listedIds(field: Field, rows: readonly Pick<Row, "cells">[], ctx: Context, depth = 0): Set<string> {
  const ids = (id: string) => new Set(rows.flatMap((r) => (Array.isArray(r.cells[id]) ? (r.cells[id] as string[]) : [])));
  if (field.type === "relation") return ids(field.id);
  const relation = ctx.fields.find((f) => f.id === field.relationField && f.type === "relation");
  const fields = ctx.schemas?.[relation?.relationPage || ""];
  const target = fields?.find((f) => f.id === field.rollupField);
  if (!relation || !fields || !target || depth > 5) return new Set();
  const linked = ids(relation.id);
  return listedIds(target, (ctx.related?.[relation.relationPage || ""] || []).filter((r) => linked.has(r.id)), { ...ctx, fields }, depth + 1);
}

/**
 * The records to choose from: those that appear in the rollup of `rows`, and
 * the ones the condition already names. `rows` null: a large database whose
 * records are only partly here; then all records of the listed database.
 */
export function rollupChoices(field: Field, node: Pick<Filter, "value" | "values">, rows: readonly Pick<Row, "cells">[] | null, ctx: Context): Row[] {
  const records = ctx.related?.[rollupDatabase(field, ctx) || ""] || [];
  if (!rows) return records;
  const listed = listedIds(field, rows, ctx);
  for (const id of [node.value, ...(node.values || [])]) listed.add(id);
  return records.filter((r) => listed.has(r.id));
}

export const recordTitle = (row: Row, databaseId: string, schemas?: Record<string, Field[]>) => cellText(row.cells[schemas?.[databaseId]?.[0]?.id ?? "title"]);

/** The names of the records a condition holds by id, for its words (lib/database-phone.ts). */
export function recordNames(fieldId: string, ctx: Context, t: (de: string, en: string) => string): (value: string) => string | undefined {
  const field = ctx.fields.find((f) => f.id === fieldId);
  const databaseId = field?.type === "relation" ? field.relationPage : rollupDatabase(field, ctx);
  return (value) => {
    if (!databaseId) return undefined;
    if (value === THIS_RECORD) return t("Dieser Eintrag", "This record");
    if (!UUID.test(value)) return undefined;
    const row = ctx.related?.[databaseId]?.find((r) => r.id === value);
    return row ? recordTitle(row, databaseId, ctx.schemas) || t("Ohne Titel", "Untitled") : t("Nicht verfügbar", "Not available");
  };
}
