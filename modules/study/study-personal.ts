// A person's own study settings (study_prefs): the time zone and day start
// remembered for work without a browser, their limits and retention per
// deck, "Heute mehr lernen" for today, their deck options (#811) and the
// FSRS weights that apply (modules/study/study-params.ts).
import { z } from "zod";
import { and, eq, inArray, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { studyCardsTable } from "./db-schema/study-cards";
import { studyPrefsTable } from "./db-schema/study-prefs";
import type { FsrsParams } from "./fsrs";
import { DEFAULT_DAY_START, studyZone } from "./study-day";
import { STUDY_DEFAULTS, deckOptions, ownOptions, type StudySettings } from "@/modules/shared/study-schema";
import { ALL_DECKS, groupOf, groupParams, personalWeights, subdeckValue } from "./study-params";
import { cardKey } from "./study-queue";
import type { Identity, Row } from "@/modules/shared/types";

export const zoneInput = z.string().max(100).optional();

export async function prefsOf(userId: string, pageId: string) {
  const [row] = await orm
    .select({
      new_per_day: studyPrefsTable.new_per_day,
      reviews_per_day: studyPrefsTable.reviews_per_day,
      retention: studyPrefsTable.retention,
      extra: studyPrefsTable.extra,
      time_zone: studyPrefsTable.time_zone,
      day_start: studyPrefsTable.day_start,
      options: studyPrefsTable.options,
    })
    .from(studyPrefsTable)
    .where(and(eq(studyPrefsTable.user_id, userId), eq(studyPrefsTable.page_id, pageId)))
    .limit(1);
  return row;
}
// The zone of the request, else the remembered one, else UTC; and the
// person's day start.
export async function clockOf(userId: string, zone: Parameters<typeof studyZone>[0]) {
  const global = await prefsOf(userId, ALL_DECKS);
  return { zone: studyZone(zone, global?.time_zone), dayStart: global?.day_start ?? DEFAULT_DAY_START, remembered: global?.time_zone ?? null };
}
// clockOf, and a valid zone of the request remembered for work without a
// browser (the reminders).
export async function zoneFor(user: Identity, zone: Parameters<typeof studyZone>[0]) {
  const clock = await clockOf(user.id, zone);
  if (clock.zone !== clock.remembered && clock.zone === zone)
    await orm
      .insert(studyPrefsTable)
      .values({ user_id: user.id, page_id: ALL_DECKS, time_zone: clock.zone, updated_at: Date.now() })
      .onConflictDoUpdate({ target: [studyPrefsTable.user_id, studyPrefsTable.page_id], set: { time_zone: sql`excluded.time_zone`, updated_at: sql`excluded.updated_at` } });
  return { zone: clock.zone, dayStart: clock.dayStart };
}
type Extra = Record<string, { new?: number; review?: number }>;
export const extraOf = (raw: string | null | undefined): Extra => {
  try {
    const value: Extra = JSON.parse(raw || "{}");
    return z.util.isObject(value) ? value : {};
  } catch (error) {
    console.warn("study: unreadable study_prefs.extra", error);
    return {};
  }
};
type OwnLimits = { new_per_day?: number | null; reviews_per_day?: number | null; extra?: string | null } | undefined;
// A deck's daily limits for the person on `day`: their own, else the deck's,
// else the defaults – with that day's "Heute mehr lernen" (`limits`) and
// without (`base`, the limits of any other day).
export function dailyLimits(own: OwnLimits, settings: Pick<StudySettings, "newPerDay" | "reviewsPerDay">, day: string) {
  const more = extraOf(own?.extra)[day] || {};
  const base = { new: own?.new_per_day ?? settings.newPerDay ?? STUDY_DEFAULTS.newPerDay, review: own?.reviews_per_day ?? settings.reviewsPerDay ?? STUDY_DEFAULTS.reviewsPerDay };
  const moreToday = { new: more.new || 0, review: more.review || 0 };
  return { base, moreToday, limits: { new: base.new + moreToday.new, review: base.review + moreToday.review } };
}
// The limits and retention that apply to a person, and where they come from.
export async function effective(user: Identity, pageId: string, settings: StudySettings, day: string) {
  const own = await prefsOf(user.id, pageId);
  // The deck options (#811): the person's own, else the deck's.
  const mineOptions = ownOptions(own?.options);
  const options = deckOptions(settings, mineOptions);
  const daily = dailyLimits(own, settings, day);
  const retention = own?.retention ?? settings.retention ?? STUDY_DEFAULTS.retention;
  // The person's optimised weights (§23): the deck's own, else those for
  // all decks, else FSRS-6's defaults.
  const { weights, ...deckModel } = await personalWeights(user.id, pageId);
  // Parts of the deck with weights of their own (#344): sub-decks, card types.
  const groups = new Map([...(await groupParams(user.id, pageId))].map(([key, g]) => [key, g.w]));
  const model = { ...deckModel, groups: groups.size };
  const params: FsrsParams = {
    retention,
    learningSteps: options.learningSteps,
    relearningSteps: options.relearningSteps,
    maxInterval: options.maxInterval,
    ...(!!weights && { weights }),
  };
  return {
    params,
    model,
    groups,
    limits: daily.limits,
    baseLimits: daily.base,
    prefs: {
      newPerDay: own?.new_per_day ?? null,
      reviewsPerDay: own?.reviews_per_day ?? null,
      retention: own?.retention ?? null,
      moreToday: daily.moreToday,
      options: mineOptions,
    },
    options,
    deck: { newPerDay: settings.newPerDay, reviewsPerDay: settings.reviewsPerDay, retention: settings.retention, options: deckOptions(settings) },
  };
}

export type Mine = Awaited<ReturnType<typeof effective>>;
// The parameters a card is scheduled with: its part's weights, if any.
export const paramsWith = (mine: Mine, group: string | null): FsrsParams => (group && mine.groups.has(group) ? { ...mine.params, weights: mine.groups.get(group)! } : mine.params);
// The part of each card (row × sub) whose weights apply – nothing to read
// while the person has no weights for parts of this deck.
export async function cardGroups(pageId: string, settings: StudySettings, groups: { readonly size: number; has(key: string): boolean }, rowIds: string[]) {
  const out = new Map<string, string | null>();
  if (!groups.size || !rowIds.length) return out;
  const ids = [...new Set(rowIds)];
  for (let i = 0; i < ids.length; i += 400) {
    const part = ids.slice(i, i + 400);
    const cells = new Map<string, Row["cells"]>();
    if (settings.subdeck)
      for (const r of await orm
        .select({ id: rowsTable.id, cells: rowsTable.cells })
        .from(rowsTable)
        .where(and(eq(rowsTable.page_id, pageId), inArray(rowsTable.id, part))))
        cells.set(r.id, JSON.parse(r.cells || "{}"));
    for (const c of await orm
      .select({ row_id: studyCardsTable.row_id, sub: studyCardsTable.sub, kind: studyCardsTable.kind })
      .from(studyCardsTable)
      .where(and(eq(studyCardsTable.page_id, pageId), inArray(studyCardsTable.row_id, part))))
      out.set(cardKey(c.row_id, c.sub), groupOf(groups, { kind: c.kind, subdeck: subdeckValue(cells.get(c.row_id), settings.subdeck?.field) }));
  }
  return out;
}
export async function cardParams(pageId: string, settings: StudySettings, mine: Mine, rowId: string, sub: string) {
  if (!mine.groups.size) return mine.params;
  return paramsWith(mine, (await cardGroups(pageId, settings, mine.groups, [rowId]))
    .get(cardKey(rowId, sub)) ?? null);
}
