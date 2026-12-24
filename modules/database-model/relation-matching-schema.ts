// The filter of the relation picker (#1694): which properties of the linked
// database it offers and what it asks the server (POST
// /api/pages/{id}/matching, modules/databases/relation-matching.ts). The browser only has
// the linked records' titles (modules/database-model/related-data.ts relatedForView()), so the
// server judges the conditions. Client-safe.
import { z } from "zod";
import { operatorsFor } from "./database-filters";
import { personalFiltersSchema } from "./personal-filters";
import type { Field } from "@/modules/shared/types";

export const matchingSchema = z.object({
  // Conditions joined with AND, as in personal filters: the ids of the
  // records that match them.
  filter: personalFiltersSchema.optional(),
  // One of the database's relations: the titles of the records it can hold,
  // to choose a condition's value from.
  relation: z.string().min(1).max(500).optional(),
});
export type MatchingAnswer = { ids?: string[]; titles?: { id: string; title: string }[] };

// The properties to filter by, `fields` being those the person sees. None
// where the database has only its title: the search finds records by that.
// Sprints are left out: their names belong to the linked database's settings,
// which the picker does not have.
export function relationFilterFields(fields: readonly Field[] | undefined): Field[] {
  const offered = (fields || []).filter((f) => f.type !== "sprint" && operatorsFor(f).length > 0);
  return offered.some((f) => f.id !== fields![0].id) ? offered : [];
}
