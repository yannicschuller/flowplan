// A person's optimised FSRS weights (docs/specs/flashcards.md §23), stored
// in study_prefs.params: per deck (page_id = the deck) or for all their
// decks (page_id = ''), like their limits and retention. A deck uses its
// own weights, else the ones for all decks, else FSRS-6's defaults.
// Parts of a deck (#344) may have weights of their own: a sub-deck (a
// value of the select property the card mapping names as `subdeck`) or a
// card type, in study_prefs.group_params of the deck's row – a card uses
// its sub-deck's, else its card type's, else the deck's. Kept apart from
// `params`, so a deck's own weights read as before.
import { z } from "zod";
import type { Row as DatabaseRow } from "@/modules/shared/types";
import { and, eq, gt, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { reviewLogTable } from "@/modules/platform/db-schema/review-log";
import { studyPrefsTable } from "./db-schema/study-prefs";
import { MIN_REVIEWS, clampWeights, validWeights, type Fit } from "./fsrs/optimize";
import { cardTypes } from "@/modules/shared/study-schema";

export type ParamsScope = "deck" | "all";
// The study_prefs row of a person's settings for all their decks.
export const ALL_DECKS = "";
// What study_prefs.params holds (JSON).
type StoredParams = { version: 1; w: number[]; reviews: number; fit?: { before: Fit; after: Fit } };
export type ModelInfo = { source: "default" | ParamsScope; at: number | null; reviews: number | null; fit: StoredParams["fit"] | null };

// A part of a deck: "subdeck:<value>" or "type:<card type>".
export const GROUP_KEY = new RegExp(`^(subdeck:[^\\u0000]{1,100}|type:(${cardTypes.join("|")}))$`);
export const MAX_GROUPS = 100;
export type StoredGroup = StoredParams & { at: number };
function parseGroups(raw: string | null | undefined): Map<string, StoredGroup> {
  const out = new Map<string, StoredGroup>();
  if (!raw) return out;
  try {
    const value: unknown = JSON.parse(raw);
    if (!z.util.isObject(value)) return out;
    for (const [key, entry] of Object.entries(value)) {
      if (!GROUP_KEY.test(key) || !z.util.isObject(entry)) continue;
      const stored = parseParams(JSON.stringify(entry));
      if (stored) out.set(key, { ...stored, at: Number(entry.at) || 0 });
    }
  } catch (error) {
    // Unreadable: no weights of parts.
    console.warn("study: unreadable study_prefs.group_params", error);
  }
  return out;
}
export async function groupParams(userId: string, pageId: string) {
  const [row] = await orm
    .select({ group_params: studyPrefsTable.group_params })
    .from(studyPrefsTable)
    .where(and(eq(studyPrefsTable.user_id, userId), eq(studyPrefsTable.page_id, pageId)))
    .limit(1);
  return parseGroups(row?.group_params);
}
// The value of a card's sub-deck property (a select: one value).
const subdeckName = z.string();
export function subdeckValue(cells: DatabaseRow["cells"] | null | undefined, field: string | undefined) {
  if (!field || !cells) return null;
  const v = cells[field];
  const name = subdeckName.safeParse(Array.isArray(v) ? v[0] : v);
  return name.success && name.data.trim() ? name.data.slice(0, 100) : null;
}
// The part whose weights a card uses: its sub-deck's, else its type's.
export function groupOf(groups: { has(key: string): boolean }, card: { kind: string; subdeck: string | null }) {
  if (card.subdeck !== null && groups.has(`subdeck:${card.subdeck}`)) return `subdeck:${card.subdeck}`;
  if (groups.has(`type:${card.kind}`)) return `type:${card.kind}`;
  return null;
}

export function parseParams(raw: string | null | undefined): StoredParams | null {
  if (!raw) return null;
  try {
    const value: { w?: unknown; reviews?: unknown; fit?: StoredParams["fit"] } = JSON.parse(raw);
    if (!value || !validWeights(value.w)) return null;
    return { version: 1, w: clampWeights(value.w), reviews: Number(value.reviews) || 0, ...(!!value.fit && { fit: value.fit }) };
  } catch (error) {
    console.warn("study: unreadable stored weights", error);
    return null;
  }
}
const ROW = { page_id: studyPrefsTable.page_id, params: studyPrefsTable.params, params_at: studyPrefsTable.params_at };
type Row = { page_id: string; params: string | null; params_at: number | null };
const info = (row: Row | undefined, scope: ParamsScope): (ModelInfo & { weights: number[] }) | null => {
  const stored = parseParams(row?.params);
  return stored ? { source: scope, at: row?.params_at == null ? null : Number(row.params_at), reviews: stored.reviews, fit: stored.fit ?? null, weights: stored.w } : null;
};
const DEFAULT_INFO: ModelInfo & { weights: null } = { source: "default", at: null, reviews: null, fit: null, weights: null };

// The weights a deck uses for the person, and where they come from.
export async function personalWeights(userId: string, pageId: string) {
  const rows = await orm
    .select(ROW)
    .from(studyPrefsTable)
    .where(and(eq(studyPrefsTable.user_id, userId), inArray(studyPrefsTable.page_id, [pageId, ALL_DECKS]), isNotNull(studyPrefsTable.params)));
  return (
    info(
      rows.find((r) => r.page_id === pageId && pageId !== ALL_DECKS),
      "deck",
    ) ??
    info(
      rows.find((r) => r.page_id === ALL_DECKS),
      "all",
    ) ??
    DEFAULT_INFO
  );
}
// The weights stored for one scope (for the "before" of a new fit).
export async function storedWeights(userId: string, pageId: string, scope: ParamsScope) {
  const [row] = await orm
    .select(ROW)
    .from(studyPrefsTable)
    .where(and(eq(studyPrefsTable.user_id, userId), eq(studyPrefsTable.page_id, scope === "all" ? ALL_DECKS : pageId)))
    .limit(1);
  return info(row, scope);
}
// Every deck of the person with weights of its own.
export async function decksWithWeights(userId: string) {
  const rows = await orm
    .select({ page_id: studyPrefsTable.page_id })
    .from(studyPrefsTable)
    .where(and(eq(studyPrefsTable.user_id, userId), ne(studyPrefsTable.page_id, ALL_DECKS), isNotNull(studyPrefsTable.params)));
  return new Set(rows.map((r) => r.page_id));
}

// ---- When to optimise (again) ----

// The gentle note in "Meine Einstellungen": optimise again after this many
// new reviews, or after a month with some. Here, next to the weights it
// judges, because both the queue (study-session.ts) and the optimiser
// (study-optimize.ts) answer with it.
const REOPTIMIZE_REVIEWS = 1000,
  REOPTIMIZE_DAYS = 30,
  REOPTIMIZE_SOME = 200;
// The ratings of a scope that count: a deck's, or all decks' (no condition).
export const scopeFilter = (scope: ParamsScope, pageId: string) => (scope === "deck" ? eq(reviewLogTable.page_id, pageId) : undefined);
export async function reviewCount(userId: string, scope: ParamsScope, pageId: string, after?: number) {
  const [r] = await orm
    .select({ n: sql<number>`count(*)` })
    .from(reviewLogTable)
    .where(and(eq(reviewLogTable.user_id, userId), isNull(reviewLogTable.undone_at), scopeFilter(scope, pageId), after === undefined ? undefined : gt(reviewLogTable.reviewed_at, after)));
  return Number(r?.n || 0);
}
export async function optimizerNote(userId: string, pageId: string, model: Pick<ModelInfo, "source" | "at">, now: number) {
  const reviews = await reviewCount(userId, "deck", pageId);
  if (model.source === "default" || model.at === null) return { reviews, since: null, suggest: reviews >= MIN_REVIEWS ? ("first" as const) : null };
  const since = await reviewCount(userId, model.source, pageId, model.at);
  const due = since >= REOPTIMIZE_REVIEWS || (now - model.at >= REOPTIMIZE_DAYS * 86_400_000 && since >= REOPTIMIZE_SOME);
  return { reviews, since, suggest: due ? ("again" as const) : null };
}
