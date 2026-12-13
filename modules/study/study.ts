// Flashcards (docs/specs/flashcards.md): a database with a card mapping
// (databases.settings.study) is a deck, its records are cards, and every
// person has their own learning state (card_states) and log (review_log).
// This file holds the study.* commands of the command API and the
// settings; the parts are
// - study-deck.ts: the deck, its card index and the cards a person may study,
// - study-state.ts: a card's learning state, its log and leeches,
// - study-personal.ts: the person's own settings and the parameters that apply,
// - study-session.ts: the overview, the next cards, the offline copy,
// - study-review.ts: rating, undo, offline ratings, imported history,
// - study-optimize.ts: optimising the FSRS weights,
// - study-export.ts: CSV and Anki export,
// - study-cards.ts, study-custom-session.ts, study-stats.ts: the card list
//   and card actions, custom study, due counts and statistics.
// Reading is enough to study (§7.1); the card mapping (study.settings) needs
// write access, checked in modules/api/api.ts (saveStudySettings,
// study-deck.ts).
import { z } from "zod";
import { sql } from "drizzle-orm";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { orm } from "@/modules/platform/orm";
import { studyPrefsTable } from "./db-schema/study-prefs";
import { HttpError } from "@/modules/platform/http-error";
import { REMIND_AT, reminderMoment, studyDay } from "./study-day";
import { DECK_OPTION_KEYS, ownOptions, studyPrefsInput } from "@/modules/shared/study-schema";
import { ALL_DECKS } from "./study-params";
import type { Identity } from "@/modules/shared/types";
import { deckOf, requireDeck } from "./study-deck";
import { extraOf, prefsOf, zoneFor, zoneInput } from "./study-personal";
import { overviewOf, studyQueue } from "./study-session";
import { studyReview, studyReviews, studyUndo } from "./study-review";
import { studyHistory, studyOptimize, studyParams } from "./study-optimize";
import { studyCardAction, studyCardInfo, studyCardUndo, studyCards } from "./study-cards";
import { studyCustom } from "./study-custom-session";
import { studyDue, studyStats } from "./study-stats";

const uuid = z.string().uuid();

// The daily study reminder (§10.3, modules/study/study-reminders.ts): a local time
// 'HH:MM' or null (off), with the zone it means. Set after today's moment
// has passed, it starts tomorrow; setting it counts as activity for the
// pause after 30 days without studying.
const reminderInput = z.object({ remindAt: z.string().regex(REMIND_AT).nullable(), zone: zoneInput });
async function studyReminder(user: Identity, raw: Parameters<CommandRunner>[1]) {
  const input = reminderInput.parse(raw);
  const clock = await zoneFor(user, input.zone);
  const now = Date.now();
  const day = studyDay(now, clock.zone, clock.dayStart);
  const passed = !!input.remindAt && now >= reminderMoment(day, input.remindAt, clock.zone, clock.dayStart);
  await orm
    .insert(studyPrefsTable)
    .values({ user_id: user.id, page_id: ALL_DECKS, time_zone: clock.zone, remind_at: input.remindAt, reminded_day: passed ? day : null, reminder_paused_at: null, updated_at: now })
    .onConflictDoUpdate({
      target: [studyPrefsTable.user_id, studyPrefsTable.page_id],
      set: {
        time_zone: sql`excluded.time_zone`,
        remind_at: sql`excluded.remind_at`,
        reminded_day: sql`excluded.reminded_day`,
        reminder_paused_at: null,
        updated_at: sql`excluded.updated_at`,
      },
    });
  return { remindAt: input.remindAt, zone: clock.zone };
}

const prefsCommand = studyPrefsInput.extend({
  pageId: uuid,
  zone: zoneInput,
  // "Heute mehr lernen": more new cards or reviews for today only.
  more: z.object({ new: z.number().int().min(0).max(9999).optional(), review: z.number().int().min(0).max(99999).optional() }).optional(),
});
async function studyPrefs(user: Identity, raw: Parameters<CommandRunner>[1]) {
  const input = prefsCommand.parse(raw);
  const deck = await deckOf(user, input.pageId);
  requireDeck(deck);
  const clock = await zoneFor(user, input.zone);
  const day = studyDay(Date.now(), clock.zone, clock.dayStart);
  const own = await prefsOf(user.id, input.pageId);
  const value = <K extends "newPerDay" | "reviewsPerDay" | "retention">(key: K, column: "new_per_day" | "reviews_per_day" | "retention") =>
    input[key] === undefined ? (own?.[column] ?? null) : input[key];
  const extra = extraOf(own?.extra);
  const today = { ...extra[day] };
  if (input.more?.new) today.new = Math.min(9999, (today.new || 0) + input.more.new);
  if (input.more?.review) today.review = Math.min(99999, (today.review || 0) + input.more.review);
  // Own deck options (#811): set, returned to the deck's (null) or kept.
  const options = ownOptions(own?.options);
  for (const key of DECK_OPTION_KEYS) {
    const v = input.options?.[key];
    if (v === null) delete options[key];
    else if (v !== undefined) Object.assign(options, { [key]: v });
  }
  await orm
    .insert(studyPrefsTable)
    .values({
      user_id: user.id,
      page_id: input.pageId,
      new_per_day: value("newPerDay", "new_per_day"),
      reviews_per_day: value("reviewsPerDay", "reviews_per_day"),
      retention: value("retention", "retention"),
      // Only today's extra: it lapses with the study day.
      extra: JSON.stringify(today.new || today.review ? { [day]: today } : {}),
      options: Object.keys(options).length ? JSON.stringify(options) : null,
      updated_at: Date.now(),
    })
    .onConflictDoUpdate({
      target: [studyPrefsTable.user_id, studyPrefsTable.page_id],
      set: {
        new_per_day: sql`excluded.new_per_day`,
        reviews_per_day: sql`excluded.reviews_per_day`,
        retention: sql`excluded.retention`,
        extra: sql`excluded.extra`,
        options: sql`excluded.options`,
        updated_at: sql`excluded.updated_at`,
      },
    });
  return await overviewOf(user, { pageId: input.pageId, zone: input.zone });
}
// The commands (modules/api/api.ts): reading the deck is enough for everything but
// the mapping (study.settings, checked there with write access).
export async function studyCommand(user: Identity, action: string, b: Parameters<CommandRunner>[1]) {
  switch (action) {
    case "study.queue":
      return await studyQueue(user, b);
    case "study.review":
      return await studyReview(user, b);
    case "study.reviews":
      return await studyReviews(user, b);
    case "study.reminder":
      return await studyReminder(user, b);
    case "study.undo":
      return await studyUndo(user, b);
    case "study.prefs":
      return await studyPrefs(user, b);
    case "study.history":
      return await studyHistory(user, b);
    case "study.params":
      return await studyParams(user, b);
    case "study.optimize":
      return await studyOptimize(user, b);
    case "study.cards":
      return await studyCards(user, b);
    case "study.card":
      return await studyCardAction(user, b);
    case "study.card.undo":
      return await studyCardUndo(user, b);
    case "study.info":
      return await studyCardInfo(user, b);
    case "study.custom":
      return await studyCustom(user, b);
    case "study.due":
      return await studyDue(user, b);
    case "study.stats":
      return await studyStats(user, b);
    default:
      throw new HttpError(400, "Unbekannte Aktion.");
  }
}
