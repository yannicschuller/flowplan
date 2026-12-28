// A single number from a database for dashboards: how many records, or the
// sum, average, minimum or maximum of a number property – over all records
// or those a view shows (its filters). Only for people who can read the
// database; private records count only when they can see them.
import { z } from "zod";
import { all, one } from "./db";
import { HttpError } from "./auth";
import { requirePage } from "./permissions";
import { journalLocked, requireUnlocked } from "./journal-extras";
import { visibleFields } from "./field-access";
import { queryDatabaseRows } from "./database-query";
import { calculatedNumberText } from "./field-format";
import { numberField } from "./cell-label";
import { rollupSchemas } from "./related-data";
import { contentLocale } from "./content-locale";
import { localeTag } from "./i18n";
import type { Field, Identity, View } from "./types";
import { flatMapAsync, mapAsync } from "./each-async";

export const metricSchema = z.object({
  source: z.string().uuid(),
  view: z.string().max(80).optional().default(""),
  aggregate: z.enum(["count", "sum", "average", "min", "max"]).default("count"),
  field: z.string().max(80).optional().default(""),
});
export type MetricQuery = z.infer<typeof metricSchema>;

// `target`: also written as the value is ("4.000,00 €").
export async function computeMetric(user: Identity, query: MetricQuery, target?: number | null) {
  const page = await requirePage(user, query.source);
  if (page.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
  await requireUnlocked(user, page);
  const raw = await one<{ fields: string; views: string }>("SELECT fields,views FROM databases WHERE page_id=?", page.id);
  if (!raw) throw new HttpError(404, "Datenbank nicht gefunden.");
  const fields: Field[] = JSON.parse(raw.fields);
  const views: View[] = JSON.parse(raw.views);
  const view = views.find((v) => v.id === query.view);
  // Only a property this person may read (lib/field-access.ts).
  const field = (await visibleFields(user, page, fields)).find((f) => f.id === query.field);
  if (query.aggregate !== "count" && !field) throw new HttpError(400, "Eigenschaft fehlt.");
  // The view's filter on the server (lib/database-query.ts); a count reads
  // no record whole.
  const shown = await queryDatabaseRows(
    user,
    page,
    fields,
    view || ({ id: "all", name: "", type: "table", filters: [], sorts: [] } as unknown as View),
    { countOnly: query.aggregate === "count" },
  );
  let value: number | null = shown.total;
  if (query.aggregate !== "count" && field) {
    const numbers = shown.rows
      .map((r) => r.cells[field.id])
      .map((v) => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN))
      .filter((n) => Number.isFinite(n));
    value = !numbers.length
      ? null
      : query.aggregate === "sum"
        ? numbers.reduce((a, b) => a + b, 0)
        : query.aggregate === "average"
          ? numbers.reduce((a, b) => a + b, 0) / numbers.length
          : query.aggregate === "min"
            ? Math.min(...numbers)
            : Math.max(...numbers);
  }
  // Numbers in the property's own format (currency, percent …), written as
  // the reader's language does.
  const terms = field && query.aggregate !== "count" ? numberField(field, { fields, schemas: await rollupSchemas(user, page, fields, [field]) }) : undefined;
  const text = (n: number) => calculatedNumberText(n, terms, localeTag(contentLocale()));
  const formatted = value === null ? "–" : text(value);
  return {
    value,
    formatted,
    source: page.title || "",
    view: view?.name || "",
    field: field?.name || "",
    records: shown.total,
    ...(typeof target === "number" ? { targetText: text(target) } : {}),
  };
}

// Databases and their views and number properties, for choosing a source.
export async function metricSources(user: Identity, workspaceId: string) {
  return await mapAsync(await flatMapAsync(await all<{ id: string; title: string; fields: string; views: string }>(
    "SELECT p.id,p.title,d.fields,d.views FROM pages p JOIN databases d ON d.page_id=p.id WHERE p.workspace_id=? AND p.deleted_at IS NULL AND p.kind='database' ORDER BY p.title",
    workspaceId,
  ), async (p) => {
      try {
        const page = await requirePage(user, p.id);
        // Databases below a journal behind a PIN are no source.
        return (await journalLocked(user, page)) ? [] : [{ ...p, page }];
      } catch {
        return [];
      }
    }), async (p) => ({
      id: p.id,
      title: p.title,
      views: (JSON.parse(p.views) as View[]).filter((v) => v.type !== "form").map((v) => ({ id: v.id, name: v.name })),
      // Without properties hidden from this person.
      numbers: (await visibleFields(user, p.page, JSON.parse(p.fields) as Field[]))
        .filter((f) => ["number", "formula", "rollup"].includes(f.type))
        .map((f) => ({ id: f.id, name: f.name })),
    }));
}
